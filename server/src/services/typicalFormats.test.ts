import { beforeEach, describe, expect, it } from 'vitest';
import { createDb, type Db } from '../db/index.js';
import { households } from '../db/schema.js';
import { addDays, today } from '../domain/dates.js';
import { typicalFormat } from '../domain/typicalFormats.js';
import { createServices, type Services } from './index.js';

let db: Db;
let svc: Services;
beforeEach(() => {
  db = createDb(':memory:');
  svc = createServices(db, db.insert(households).values({ name: 'H', createdAt: Date.now() }).returning().get().id);
});

const plan = (name: string, quantity: number, unit: string) => {
  const recipe = svc.recipes.create({
    name: `Dish ${name}`,
    servings: 1,
    ingredients: [{ name, quantity, unit }],
    steps: [{ text: 'Cook' }],
  });
  svc.planner.add({ date: addDays(today(), 2), mealType: 'dinner', recipeId: recipe.id, servings: 1 });
};
const generate = () => svc.shopping.generateFromPlan({ from: today(), to: addDays(today(), 14), includeLowStock: false });
const butter = () => svc.products.findByName('Beurre')!;
const buyAll = () => {
  for (const line of svc.shopping.list()) svc.shopping.setChecked(line.id, true);
  svc.shopping.completePurchase(undefined);
};

describe('typical pack sizes', () => {
  it('knows common products by their exact name, accents and ligatures aside', () => {
    expect(typicalFormat(['Beurre'], 'g')).toEqual({ size: 250, unit: 'g' });
    expect(typicalFormat(['Œufs'], 'piece')).toEqual({ size: 6, unit: 'piece' });
    expect(typicalFormat(['Pâtes'], 'g')).toEqual({ size: 500, unit: 'g' });
    expect(typicalFormat(['Beurre président', 'beurre doux'], 'g')).toEqual({ size: 250, unit: 'g' }); // an alias counts
    for (const other of ['Beurre de cacahuète', 'Pâte', 'Pâté', 'Laitue']) expect(typicalFormat([other], 'g')).toBeNull();
  });

  it('rounds a first purchase up to a typical pack, marked as an estimate, without writing it on the product', () => {
    plan('Beurre', 15, 'g');
    expect(generate()[0]).toMatchObject({
      quantity: 250,
      unit: 'g',
      needed: 15,
      surplus: 235,
      packSize: 250,
      packs: 1,
      packEstimated: true,
    });
    expect(butter()).toMatchObject({ buyPackSize: null, buyPackSource: null });
  });

  it('lets a known format win', () => {
    svc.products.update({ id: svc.products.findOrCreate('Beurre', 'g').id, buyPack: { size: 125, unit: 'g' } });
    plan('Beurre', 15, 'g');
    expect(generate()[0]).toMatchObject({ quantity: 125, packEstimated: false });
  });

  it('leaves loose products, other aisles, unknown names and units it cannot convert as they were', () => {
    svc.products.update({ id: svc.products.findOrCreate('Beurre', 'g').id, buyLoose: true });
    svc.products.update({ id: svc.products.findOrCreate('Lait', 'g').id, category: 'produce' });
    plan('Beurre', 15, 'g');
    plan('Lait', 100, 'g');
    plan('Quinoa', 80, 'g');
    plan('Mozzarella', 1, 'piece');
    for (const line of generate()) expect(line).toMatchObject({ packEstimated: false, needed: null });
  });

  it('learns nothing from an estimated line bought as it was', () => {
    plan('Beurre', 15, 'g');
    generate();
    buyAll();
    expect(butter().buyPackSize).toBeNull();
    expect(svc.stock.list().find((s) => s.name === 'Beurre')?.quantity).toBe(250);
  });

  it('learns from an estimated line whose quantity was corrected', () => {
    plan('Beurre', 15, 'g');
    const [line] = generate();
    expect(svc.shopping.setChecked(line.id, true, undefined, 125)).toMatchObject({ quantity: 125, packEstimated: false });
    svc.shopping.completePurchase(undefined);
    expect(butter()).toMatchObject({ buyPackSize: 125, buyPackSource: 'learned' });
  });

  it('keeps the estimate when the same quantity is sent back', () => {
    plan('Beurre', 15, 'g');
    const [line] = generate();
    expect(svc.shopping.setChecked(line.id, true, undefined, 250)).toMatchObject({ packEstimated: true });
  });

  it('rounds the waiting line again when the real pack size is given', () => {
    plan('Beurre', 300, 'g');
    expect(generate()[0]).toMatchObject({ quantity: 500, packs: 2 });
    svc.products.update({ id: butter().id, buyPack: { size: 125, unit: 'g' } });
    expect(svc.shopping.list()[0]).toMatchObject({ quantity: 375, needed: 300, surplus: 75, packs: 3, packEstimated: false });
  });

  it('goes back to the exact need when the product is then said to have no format', () => {
    plan('Beurre', 15, 'g');
    generate();
    svc.products.update({ id: butter().id, buyPack: null });
    expect(svc.shopping.list()[0]).toMatchObject({ quantity: 250, packEstimated: true }); // clearing a format says nothing new
    svc.products.update({ id: butter().id, buyLoose: true });
    expect(generate()[0]).toMatchObject({ quantity: 15, packEstimated: false });
  });
});
