import { beforeEach, describe, expect, it } from 'vitest';
import { createDb, type Db } from '../db/index.js';
import { households } from '../db/schema.js';
import { guessCategory, isFoodProduct, isNonFoodCategory, tracksStock } from '../domain/categories.js';
import { createServices, type Services } from './index.js';

let db: Db;
let svc: Services;
let other: Services;
const newHousehold = (name = 'H') => db.insert(households).values({ name, createdAt: Date.now() }).returning().get().id;

beforeEach(() => {
  db = createDb(':memory:');
  svc = createServices(db, newHousehold('A'));
  other = createServices(db, newHousehold('B'));
});

describe('non-food categories and inference', () => {
  it('guesses dedicated non-food aisles in French and English', () => {
    expect(guessCategory('Dentifrice')).toBe('hygiene');
    expect(guessCategory('Shower gel')).toBe('hygiene');
    expect(guessCategory('Couches taille 3')).toBe('baby');
    expect(guessCategory('Croquettes chat')).toBe('pets');
    expect(guessCategory('Piles AA')).toBe('home');
    expect(guessCategory('Papier cuisson')).toBe('home');
    expect(guessCategory('Lessive liquide')).toBe('household');
    expect(guessCategory('Toilet paper')).toBe('household');
    expect(guessCategory('Tomates')).toBe('produce');
  });

  it('infers isFood and trackStock from aisle/name and honours explicit overrides', () => {
    expect(isNonFoodCategory('hygiene')).toBe(true);
    expect(isNonFoodCategory('pets')).toBe(true);
    expect(isNonFoodCategory('produce')).toBe(false);

    expect(isFoodProduct({ name: 'Dentifrice', category: null, isFood: null })).toBe(false);
    expect(tracksStock({ name: 'Dentifrice', category: null, isFood: null, trackStock: null })).toBe(false);
    expect(tracksStock({ name: 'Dentifrice', category: null, isFood: null, trackStock: true })).toBe(true);
    expect(isFoodProduct({ name: 'Tomates', category: null, isFood: null })).toBe(true);
    expect(tracksStock({ name: 'Tomates', category: null, isFood: null, trackStock: null })).toBe(true);
    expect(isFoodProduct({ name: 'Custom item', category: 'other', isFood: false })).toBe(false);
  });
});

describe('non-food shopping, purchases and budget', () => {
  it('completes non-food items without adding them to kitchen stock, while recording the expense and price', () => {
    const food = svc.shopping.add({ name: 'Tomates', quantity: 1, unit: 'kg' });
    const hygiene = svc.shopping.add({ name: 'Dentifrice', quantity: 2, unit: 'piece' });
    const explicit = svc.shopping.add({ name: 'Cadeau', quantity: 1, unit: 'piece', nonFood: true });

    expect(food.isFood).toBe(true);
    expect(food.trackStock).toBe(true);
    expect(food.storeIn).toBe('pantry');

    expect(hygiene.isFood).toBe(false);
    expect(hygiene.trackStock).toBe(false);
    expect(hygiene.storeIn).toBeNull();
    expect(hygiene.category).toBe('hygiene');

    expect(explicit.isFood).toBe(false);
    expect(explicit.trackStock).toBe(false);
    expect(explicit.category).toBe('household');

    svc.shopping.setChecked(food.id, true, 3.5);
    svc.shopping.setChecked(hygiene.id, true, 4.0);
    svc.shopping.setChecked(explicit.id, true, 12.0);

    const res = svc.shopping.completePurchase(undefined, { store: 'Super U' });
    expect(res.movedToStock).toBe(1);
    expect(res.completedNonStock).toBe(2);
    expect(res.expenseId).not.toBeNull();

    // Only Tomates entered kitchen stock.
    const stockNames = svc.stock.list().map((s) => s.name);
    expect(stockNames).toEqual(['Tomates']);
    expect(svc.shopping.list()).toHaveLength(0);

    // Price history and budget split both include the non-food items.
    const summary = svc.budget.summary({ from: '2000-01-01', to: '2099-12-31' });
    expect(summary.totalCents).toBe(1950);
    expect(summary.foodCents).toBe(350);
    expect(summary.nonFoodCents).toBe(1600);
  });

  it('adds a non-food item to stock when the household opts into trackStock', () => {
    const line = svc.shopping.add({ name: 'Lessive', quantity: 1, unit: 'piece' });
    svc.products.update({ id: line.productId, trackStock: true });
    const refreshed = svc.shopping.get(line.id);
    expect(refreshed.isFood).toBe(false);
    expect(refreshed.trackStock).toBe(true);
    expect(refreshed.storeIn).toBe('pantry');

    svc.shopping.setChecked(line.id, true, 8.9);
    const res = svc.shopping.completePurchase(undefined, {});
    expect(res.movedToStock).toBe(1);
    expect(res.completedNonStock).toBe(0);
    expect(svc.stock.list().map((s) => s.name)).toEqual(['Lessive']);
  });

  it('skips kitchen stock for non-food lines in purchase.apply while still consuming the shopping list', () => {
    svc.shopping.add({ name: 'Shampoing', quantity: 1, unit: 'piece' });
    svc.shopping.add({ name: 'Lait', quantity: 1, unit: 'l' });

    const parsed = svc.purchase.parse('1 Shampoing 4.50€\n1 l Lait 1.20€');
    expect(parsed.lines[0]).toMatchObject({ name: 'Shampoing', isFood: false, trackStock: false });
    expect(parsed.lines[1]).toMatchObject({ name: 'Lait', isFood: true, trackStock: true });

    const applied = svc.purchase.apply({
      lines: [
        { name: 'Shampoing', quantity: 1, unit: 'piece', price: 4.5 },
        { name: 'Lait', quantity: 1, unit: 'l', price: 1.2 },
      ],
      store: 'Carrefour',
    });
    expect(applied.addedToStock).toBe(1);
    expect(applied.skippedStock).toBe(1);
    expect(applied.removedFromList).toBe(2);
    expect(svc.stock.list().map((s) => s.name)).toEqual(['Lait']);
    expect(svc.shopping.list()).toHaveLength(0);
  });

  it('isolates non-food flags and budget splits between households', () => {
    svc.shopping.add({ name: 'Piles AA', quantity: 1, unit: 'piece', nonFood: true });
    const line = svc.shopping.list()[0]!;
    svc.shopping.setChecked(line.id, true, 6.0);
    svc.shopping.completePurchase(undefined, {});

    expect(other.products.list()).toHaveLength(0);
    expect(other.budget.summary({ from: '2000-01-01', to: '2099-12-31' })).toMatchObject({
      foodCents: 0,
      nonFoodCents: 0,
    });
  });

  it('skips kitchen stock for non-food in recordExpense(addToStock) and aligns byCategory with guessed aisles', () => {
    svc.budget.recordExpense({
      date: '2026-11-20',
      store: 'Carrefour',
      addToStock: true,
      location: 'pantry',
      items: [
        { name: 'Dentifrice', quantity: 1, unit: 'piece', price: 3.5 },
        { name: 'Tomates', quantity: 1, unit: 'kg', price: 2.5 },
      ],
    });
    expect(svc.stock.list().map((s) => s.name)).toEqual(['Tomates']);
    const summary = svc.budget.summary({ from: '2026-11-01', to: '2026-11-30' });
    expect(summary.foodCents).toBe(250);
    expect(summary.nonFoodCents).toBe(350);
    expect(summary.byCategory).toEqual([
      { category: 'hygiene', totalCents: 350 },
      { category: 'produce', totalCents: 250 },
    ]);
  });

  it('updates an existing expense (metadata, lines, price observations) and enforces household isolation', () => {
    const created = svc.budget.recordExpense({
      date: '2026-11-10',
      store: 'Leclerc',
      note: 'Weekly shop',
      items: [{ name: 'Lait', quantity: 1, unit: 'l', price: 1.2 }],
    });

    const updated = svc.budget.updateExpense({
      id: created.id,
      date: '2026-11-11',
      store: 'Super U',
      note: 'Corrected',
      total: 5.5,
      items: [
        { name: 'Lait', quantity: 2, unit: 'l', price: 2.6 },
        { name: 'Beurre', quantity: 250, unit: 'g', price: 2.9 },
      ],
    });
    expect(updated).toMatchObject({ date: '2026-11-11', store: 'Super U', note: 'Corrected', totalCents: 550 });
    expect(updated.items).toHaveLength(2);

    const lait = svc.products.findByName('Lait')!;
    const history = svc.prices.history(lait.id);
    expect(history.count).toBe(1);
    expect(history.observations[0]).toMatchObject({ date: '2026-11-11', store: 'Super U', cents: 130 });

    // Other household cannot update this expense.
    expect(() => other.budget.updateExpense({ id: created.id, store: 'Hack' })).toThrow();
  });
});
