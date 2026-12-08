import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, today } from '../domain/dates.js';
import { startTestApp } from './testApp.js';

let app: Awaited<ReturnType<typeof startTestApp>>;
beforeAll(async () => (app = await startTestApp()));
afterAll(() => app.close());

describe('dated availability over HTTP', () => {
  it('serves the planned meals first only when a date is given', async () => {
    const a = await app.signUp();
    await a('/api/stock', 'POST', { name: 'Skyr', quantity: 150, unit: 'g' });
    const created = await a('/api/recipes', 'POST', {
      name: 'Bowl',
      servings: 1,
      ingredients: [{ name: 'Skyr', quantity: 150, unit: 'g' }],
    });
    const { id } = await created.json();
    await a('/api/plan', 'POST', { date: addDays(today(), 1), mealType: 'breakfast', recipeId: id, servings: 1 });

    expect(await (await a(`/api/recipes/${id}/availability`)).json()).toMatchObject({ canCook: true });
    const later = await a(`/api/recipes/${id}/availability?date=${addDays(today(), 2)}`);
    expect(await later.json()).toMatchObject({ canCook: false, ingredients: [{ inStock: 0, missing: 150 }] });
    expect((await a(`/api/recipes/${id}/availability?date=tomorrow`)).status).toBe(400);
  });
});
