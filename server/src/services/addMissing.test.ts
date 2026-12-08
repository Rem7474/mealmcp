import { beforeEach, describe, expect, it } from 'vitest';
import { createDb, type Db } from '../db/index.js';
import { households } from '../db/schema.js';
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
});
