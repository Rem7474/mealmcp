import { beforeEach, describe, expect, it } from 'vitest';
import { createDb, type Db } from '../db/index.js';
import { households } from '../db/schema.js';
import { addDays, today } from '../domain/dates.js';
import { createServices, type Services } from './index.js';

let db: Db;
let svc: Services;
const household = () => createServices(db, db.insert(households).values({ name: 'H', createdAt: Date.now() }).returning().get().id);
beforeEach(() => {
  db = createDb(':memory:');
  svc = household();
});

const dish = (ingredients: { name: string; quantity: number; unit: string }[]) =>
  svc.recipes.create({ name: 'Dish', servings: 1, ingredients, steps: [{ text: 'Cook' }] }).id;
const list = () => svc.shopping.list().map(({ name, quantity, unit }) => ({ name, quantity, unit }));

describe('adding what a recipe is short of', () => {
  it('adds only the shortfall, scaled, and nothing on a second call', () => {
    svc.stock.add({ name: 'Sweet potato', quantity: 150, unit: 'g' });
    const id = dish([{ name: 'Sweet potato', quantity: 200, unit: 'g' }]);
    expect(svc.shopping.addMissing({ id })).toHaveLength(1);
    expect(list()).toEqual([{ name: 'Sweet potato', quantity: 50, unit: 'g' }]);
    expect(svc.shopping.addMissing({ id })).toEqual([]);
    // More servings: only the difference is added to the line.
    svc.shopping.addMissing({ id, servings: 2 });
    expect(list()).toEqual([{ name: 'Sweet potato', quantity: 250, unit: 'g' }]);
  });

  it('sums repeated ingredients and rounds countable ones up', () => {
    svc.stock.add({ name: 'Lemon', quantity: 1, unit: 'piece' });
    const id = dish([
      { name: 'Lemon', quantity: 1, unit: 'piece' },
      { name: 'Lemon', quantity: 0.25, unit: 'piece' },
    ]);
    svc.shopping.addMissing({ id });
    expect(list()).toEqual([{ name: 'Lemon', quantity: 1, unit: 'piece' }]);
  });

  it('writes drained weights as label weights', () => {
    svc.products.update({ id: svc.products.findOrCreate('Beans', 'g').id, drained: { netGrams: 400, drainedGrams: 250 } });
    svc.shopping.addMissing({ id: dish([{ name: 'Beans', quantity: 125, unit: 'g' }]) });
    expect(list()).toEqual([{ name: 'Beans', quantity: 200, unit: 'g' }]);
  });

  it('leaves a line without quantity alone', () => {
    svc.shopping.add({ name: 'Tuna' });
    expect(svc.shopping.addMissing({ id: dish([{ name: 'Tuna', quantity: 2, unit: 'piece' }]) })).toEqual([]);
    expect(list()).toEqual([{ name: 'Tuna', quantity: null, unit: 'piece' }]);
  });

  it('does not reach the recipe of another household', () => {
    const id = dish([{ name: 'Tuna', quantity: 2, unit: 'piece' }]);
    const other = household();
    expect(() => other.shopping.addMissing({ id })).toThrow();
    expect(other.shopping.list()).toEqual([]);
  });

  describe('together with the list generated from the plan', () => {
    const date = addDays(today(), 1);
    const named = (name: string, quantity: number) =>
      svc.recipes.create({ name, servings: 1, ingredients: [{ name: 'Flour', quantity, unit: 'g' }], steps: [{ text: 'Cook' }] }).id;
    const plan = (recipeId: number) => svc.planner.add({ date, mealType: 'dinner', recipeId, servings: 1 });
    const generate = () => svc.shopping.generate({ from: today(), to: date, includeLowStock: false });
    const total = () => svc.shopping.list().reduce((sum, line) => sum + (line.quantity ?? 0), 0);
    beforeEach(() => {
      // Bought loose, so that generated quantities are not rounded up to packs.
      svc.products.update({ id: svc.products.findOrCreate('Flour', 'g').id, buyLoose: true });
      svc.stock.add({ name: 'Flour', quantity: 100, unit: 'g' });
    });

    it('does not ask again for what was added for a planned recipe', () => {
      const id = named('Cake', 250);
      svc.shopping.addMissing({ id });
      plan(id);
      generate();
      expect(total()).toBe(150);
      // A second meal of the same recipe is short of all it needs.
      plan(id);
      generate();
      expect(total()).toBe(400);
    });

    it('still asks for it when the recipe added for is not the planned one', () => {
      // Known limit: both count on the 100 g in stock, as nothing says when an unplanned recipe will be cooked.
      svc.shopping.addMissing({ id: named('Cake', 250) });
      plan(named('Bread', 300));
      generate();
      expect(total()).toBe(350);
    });

    it('adds the shortfall even when the list holds the same product for another meal', () => {
      plan(named('Bread', 300));
      generate();
      svc.shopping.addMissing({ id: named('Cake', 250) });
      // The stock goes to the planned bread: 300 + 250 - 100.
      expect(total()).toBe(450);
    });

    it('lets a recipe planned first keep its claim on the stock', () => {
      const cake = named('Cake', 250);
      plan(cake);
      plan(named('Bread', 300));
      generate();
      expect(svc.shopping.addMissing({ id: cake })).toEqual([]);
      expect(total()).toBe(450);
    });

    it('adds nothing when the generated list already covers the planned recipe', () => {
      const id = named('Cake', 250);
      plan(id);
      generate();
      expect(svc.shopping.addMissing({ id })).toEqual([]);
      expect(total()).toBe(150);
    });

    it('keeps lines added by hand apart, and untouched by generation', () => {
      const id = named('Cake', 250);
      svc.shopping.add({ name: 'Flour', quantity: 20, unit: 'g' });
      svc.shopping.addMissing({ id });
      svc.shopping.add({ name: 'Flour', quantity: 30, unit: 'g' });
      expect(
        list()
          .map((line) => line.quantity)
          .sort(),
      ).toEqual([130, 50]);
      plan(id);
      generate();
      // 150 short, 130 of them added for the recipe: the 50 added by hand stay extra.
      expect(total()).toBe(200);
    });

    it('keeps the line, as one added by hand, when the recipe is deleted', () => {
      const id = named('Cake', 250);
      svc.shopping.addMissing({ id });
      svc.recipes.remove(id);
      svc.shopping.add({ name: 'Flour', quantity: 10, unit: 'g' });
      expect(list()).toEqual([{ name: 'Flour', quantity: 160, unit: 'g' }]);
    });
  });
});
