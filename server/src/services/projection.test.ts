import { beforeEach, describe, expect, it } from 'vitest';
import { createDb, type Db } from '../db/index.js';
import { households } from '../db/schema.js';
import { addDays, today } from '../domain/dates.js';
import { createServices, type Services } from './index.js';

let db: Db;
let svc: Services;
const household = (name: string) => createServices(db, db.insert(households).values({ name, createdAt: Date.now() }).returning().get().id);

beforeEach(() => {
  db = createDb(':memory:');
  svc = household('Test');
});

/** Relative days: the projection starts at today, fixed dates would rot. */
const day = (n: number) => addDays(today(), n);
const recipe = (name: string, ingredient: string, quantity: number, unit = 'g') =>
  svc.recipes.create({ name, servings: 1, ingredients: [{ name: ingredient, quantity, unit }] }).id;
const plan = (recipeId: number, n: number, mealType: 'breakfast' | 'lunch' | 'dinner' = 'breakfast') =>
  svc.planner.add({ date: day(n), mealType, recipeId, servings: 1 });
const range = (extra: { shoppingDate?: string; includeLowStock?: boolean; minStockDays?: number } = {}) => ({
  from: today(),
  to: day(6),
  includeLowStock: true,
  ...extra,
});
const project = () => svc.projection.project({ from: today(), to: day(30) }).meals;
const shortfalls = () => project().flatMap((m) => m.ingredients.filter((i) => i.missing > 0).map((i) => [m.date, i.name, i.missing]));

describe('chronological stock projection', () => {
  it('runs 450 g of skyr out on the fourth of five 150 g breakfasts', () => {
    svc.stock.add({ name: 'Skyr', quantity: 450, unit: 'g' });
    const bowl = recipe('Skyr bowl', 'Skyr', 150);
    for (let n = 1; n <= 5; n++) plan(bowl, n);
    expect(shortfalls()).toEqual([
      [day(4), 'Skyr', 150],
      [day(5), 'Skyr', 150],
    ]);
    const [line] = svc.shopping.generateFromPlan(range());
    expect(line).toMatchObject({ name: 'Skyr', quantity: 300, restockOnly: false });
    expect(line!.meals.map((m) => m.date)).toEqual([day(4), day(5)]);
  });

  it('leaves only the fifth breakfast short when there are 600 g', () => {
    svc.stock.add({ name: 'Skyr', quantity: 600, unit: 'g' });
    const bowl = recipe('Skyr bowl', 'Skyr', 150);
    for (let n = 1; n <= 5; n++) plan(bowl, n);
    expect(shortfalls()).toEqual([[day(5), 'Skyr', 150]]);
  });

  it('sets apart what is missing before the shopping day', () => {
    svc.stock.add({ name: 'Sweet potato', quantity: 150, unit: 'g' });
    plan(recipe('Mash', 'Sweet potato', 200), 1, 'dinner');
    plan(recipe('Roast', 'Sweet potato', 250), 4, 'dinner');
    // Shopping happens before cooking: Monday's meal can still be covered by a trip made that day.
    expect(svc.shopping.generate(range({ shoppingDate: day(1) }))).toMatchObject({ notCoverable: [], items: [{ quantity: 300 }] });
    const result = svc.shopping.generate(range({ shoppingDate: day(2) }));
    expect(result.notCoverable).toMatchObject([{ date: day(1), ingredient: 'Sweet potato', missing: 50, meal: 'Mash' }]);
    expect(result.items).toMatchObject([{ quantity: 250 }]);
    expect(result.items[0]!.meals.map((m) => m.date)).toEqual([day(4)]);
  });

  it('empties the opened pot before touching the sealed one', () => {
    svc.stock.add({ name: 'Skyr', quantity: 150, unit: 'g', packSize: 450, opened: true });
    svc.stock.add({ name: 'Skyr', packCount: 1, packSize: 450, unit: 'g' });
    const bowl = recipe('Skyr bowl', 'Skyr', 150);
    plan(bowl, 1);
    plan(bowl, 2);
    expect(project().map((m) => m.ingredients[0]!.remaining)).toEqual([
      { quantity: 450, opened: 0 },
      { quantity: 300, opened: 300 },
    ]);
  });

  it('warns about food past its date by the day of the meal, and never answers a plain yes', () => {
    svc.stock.add({ name: 'Skyr', quantity: 450, unit: 'g', expiresOn: day(5) });
    const bowl = recipe('Skyr bowl', 'Skyr', 150);
    const meal = plan(bowl, 7);
    expect(meal.expiryWarnings).toMatchObject([{ ingredient: 'Skyr', expiresOn: day(5), date: day(7), usable: true }]);
    expect(meal.stockShortfalls).toEqual([]);
    expect(svc.projection.availability({ id: bowl, servings: 1, date: day(7) })).toMatchObject({ canCook: false });
    expect(svc.budget.planCost({ from: today(), to: day(8) }).meals).toMatchObject([{ canCook: false, missing: [], expiring: ['Skyr'] }]);
  });

  it('says nothing about a line past its use-by date when the rest covers the meal', () => {
    svc.stock.add({ name: 'Skyr', quantity: 100, unit: 'g', expiresOn: day(-2), dateKind: 'use_by' });
    svc.stock.add({ name: 'Skyr', quantity: 500, unit: 'g', expiresOn: day(30) });
    const bowl = recipe('Skyr bowl', 'Skyr', 100);
    plan(bowl, 0);
    plan(bowl, 1);
    expect(project().map((m) => [m.ingredients[0]!.missing, m.expiryWarnings])).toEqual([
      [0, []],
      [0, []],
    ]);
    expect(svc.projection.availability({ id: bowl, date: day(2) })).toMatchObject({ canCook: true, expiryWarnings: [] });
  });

  it('agrees between the home screen and the plan about food past its best-before date', () => {
    svc.stock.add({ name: 'Skyr', quantity: 100, unit: 'g', expiresOn: day(-2), dateKind: 'best_before' });
    plan(recipe('Skyr bowl', 'Skyr', 100), 0);
    expect(svc.budget.planCost({ from: today(), to: today() }).meals).toMatchObject([{ canCook: false }]);
    expect(svc.nextActions.get().cards.find((c) => c.id === 'cook-today')).toMatchObject({ meals: [{ canCook: false }] });
  });

  it('does not count food past a use-by date', () => {
    svc.stock.add({ name: 'Skyr', quantity: 450, unit: 'g', expiresOn: day(2), dateKind: 'use_by' });
    plan(recipe('Skyr bowl', 'Skyr', 150), 4);
    expect(project()[0]).toMatchObject({ ingredients: [{ missing: 150 }], expiryWarnings: [{ usable: false }] });
  });

  it('gives a pack opened by an earlier meal its opened shelf life', () => {
    svc.stock.add({ name: 'Skyr', packCount: 1, packSize: 450, unit: 'g' });
    svc.products.update({ id: svc.products.findByName('Skyr')!.id, openedShelfLifeDays: 2 });
    const bowl = recipe('Skyr bowl', 'Skyr', 150);
    plan(bowl, 1);
    plan(bowl, 5);
    expect(project().map((m) => m.expiryWarnings.map((w) => w.expiresOn))).toEqual([[], [day(3)]]);
  });

  it('changes nothing when the plan fits the stock', () => {
    svc.stock.add({ name: 'Quinoa', quantity: 500, unit: 'g' });
    const bowl = recipe('Quinoa bowl', 'Quinoa', 100);
    const meals = [plan(bowl, 1), plan(bowl, 2)];
    expect(meals.map((m) => [m.stockShortfalls, m.expiryWarnings])).toEqual([
      [[], []],
      [[], []],
    ]);
    expect(svc.projection.availability({ id: bowl, date: day(1) })).toMatchObject({
      canCook: true,
      ingredients: svc.recipes.availability({ id: bowl }).ingredients,
    });
    expect(svc.shopping.generate(range())).toEqual({ items: [], notCoverable: [], expiryWarnings: [] });
    expect(svc.budget.planCost({ from: today(), to: day(6) }).meals.map((m) => m.canCook)).toEqual([true, true]);
  });

  it('leaves the same stock as cooking does, drained weights and packs included', () => {
    svc.stock.add({ name: 'Beans', packCount: 3, packSize: 200, unit: 'g' });
    svc.products.update({ id: svc.products.findByName('Beans')!.id, drained: { drainedGrams: 125, netGrams: 200 } });
    const meal = plan(recipe('Chili', 'Beans', 160), 0);
    const [projected] = project();
    svc.planner.cook(meal.id);
    const after = svc.stock.snapshot().available(svc.products.findByName('Beans')!, 'g');
    expect(projected!.ingredients[0]!.remaining.quantity).toBe(after);
  });

  it('serves earlier slots of the same day only when told which slot the recipe is for', () => {
    svc.stock.add({ name: 'Skyr', quantity: 150, unit: 'g' });
    const bowl = recipe('Skyr bowl', 'Skyr', 150);
    plan(bowl, 1, 'breakfast');
    expect(svc.projection.availability({ id: bowl, date: day(1) }).canCook).toBe(true);
    expect(svc.projection.availability({ id: bowl, date: day(1), mealType: 'dinner' }).canCook).toBe(false);
    expect(svc.projection.availability({ id: bowl, date: day(2) }).ingredients).toMatchObject([{ inStock: 0, missing: 150 }]);
  });

  it('warns the meal that causes a later one to go short', () => {
    svc.stock.add({ name: 'Skyr', quantity: 150, unit: 'g' });
    const bowl = recipe('Skyr bowl', 'Skyr', 150);
    expect(plan(bowl, 4).stockShortfalls).toEqual([]);
    expect(plan(bowl, 1).stockShortfalls).toMatchObject([{ ingredient: 'Skyr', missing: 150, unit: 'g', date: day(4) }]);
  });

  it('reports each shortfall once when several meals are planned together', () => {
    svc.stock.add({ name: 'Skyr', quantity: 150, unit: 'g' });
    const bowl = recipe('Skyr bowl', 'Skyr', 150);
    const meals = svc.planner.addMany(
      [3, 1, 2].map((n) => ({ date: day(n), mealType: 'breakfast' as const, recipeId: bowl, servings: 1 })),
    );
    expect(meals.map((m) => m.stockShortfalls.map((s) => s.date))).toEqual([[day(3)], [], [day(2)]]);
  });

  it('lets the meals before the period take their share first', () => {
    svc.stock.add({ name: 'Quinoa', quantity: 100, unit: 'g' });
    const bowl = recipe('Quinoa bowl', 'Quinoa', 100);
    plan(bowl, 1);
    plan(bowl, 9);
    const list = svc.shopping.generateFromPlan({ from: day(7), to: day(13), includeLowStock: false });
    expect(list).toMatchObject([{ quantity: 100 }]);
  });

  it('leaves out uncooked meals dated before today, wherever the range starts', () => {
    svc.stock.add({ name: 'Quinoa', quantity: 100, unit: 'g' });
    const bowl = recipe('Quinoa bowl', 'Quinoa', 100);
    plan(bowl, -1);
    plan(bowl, 1);
    const week = { from: day(-3), to: day(3) };
    expect(svc.projection.project(week).meals.map((m) => m.date)).toEqual([day(1)]);
    expect(svc.shopping.generateFromPlan({ ...week, includeLowStock: false })).toEqual([]);
  });

  it('labels restocking lines, and can keep enough for the days that follow', () => {
    svc.stock.add({ name: 'Quinoa', quantity: 100, unit: 'g' });
    svc.products.update({ id: svc.products.findByName('Quinoa')!.id, minStock: 150 });
    expect(svc.shopping.generateFromPlan(range())).toMatchObject([{ quantity: 50, restockOnly: true, meals: [] }]);
    plan(recipe('Skyr bowl', 'Skyr', 150), 8);
    expect(svc.shopping.generateFromPlan(range()).map((i) => i.name)).toEqual(['Quinoa']);
    const ahead = svc.shopping.generateFromPlan(range({ minStockDays: 3 }));
    expect(ahead.find((i) => i.name === 'Skyr')).toMatchObject({ quantity: 150, meals: [], restockOnly: true });
  });

  it('never reads another household', () => {
    svc.stock.add({ name: 'Skyr', quantity: 450, unit: 'g' });
    const bowl = recipe('Skyr bowl', 'Skyr', 150);
    plan(bowl, 1);
    const other = household('Other');
    expect(other.projection.project({ from: today(), to: day(6) }).meals).toEqual([]);
    expect(() => other.projection.availability({ id: bowl, date: day(1) })).toThrow(/not found/i);
  });
});
