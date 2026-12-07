import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { beforeEach, describe, expect, it } from 'vitest';
import { createDb } from '../db/index.js';
import { households } from '../db/schema.js';
import { addDays, today } from '../domain/dates.js';
import { createServices, type Services } from '../services/index.js';
import { createMcpServer } from './server.js';

let svc: Services;
let client: Client;

beforeEach(async () => {
  const db = createDb(':memory:');
  const household = db.insert(households).values({ name: 'H', createdAt: Date.now() }).returning().get().id;
  svc = createServices(db, household);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createMcpServer(svc).connect(serverSide);
  client = new Client({ name: 'test', version: '0' });
  await client.connect(clientSide);
});

const call = async (name: string, args: Record<string, unknown>) => {
  const res = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
  return { isError: !!res.isError, text: res.content[0].text };
};

describe('MCP tools', () => {
  it('rejects an unknown field instead of ignoring it', async () => {
    const recipe = svc.recipes.create({ name: 'Soup', servings: 2, ingredients: [] });
    const res = await call('update_recipe', { id: recipe.id, instructions: ['Boil water'] });
    expect(res.isError).toBe(true);
    expect(res.text).toContain('instructions');
    expect(svc.recipes.get(recipe.id).steps).toEqual([]);
  });

  it('advertises closed input schemas', async () => {
    const { tools } = await client.listTools();
    expect(tools.find((t) => t.name === 'update_recipe')?.inputSchema.additionalProperties).toBe(false);
  });

  it('warns about stock over time: planning, dated availability and the shopping list', async () => {
    svc.stock.add({ name: 'Skyr', quantity: 100, unit: 'g' });
    const { id } = svc.recipes.create({ name: 'Bowl', servings: 1, ingredients: [{ name: 'Skyr', quantity: 150, unit: 'g' }] });
    const date = addDays(today(), 2);
    const planned = JSON.parse((await call('plan_meal', { date, mealType: 'breakfast', recipeId: id, servings: 1 })).text);
    expect(planned.stockShortfalls).toMatchObject([{ ingredient: 'Skyr', missing: 50, date }]);
    const later = { id, date: addDays(date, 1) };
    expect(JSON.parse((await call('check_recipe_availability', later)).text).ingredients).toMatchObject([{ inStock: 0, missing: 150 }]);
    const list = JSON.parse((await call('generate_shopping_list', { from: today(), to: date, shoppingDate: addDays(date, 1) })).text);
    expect(list).toMatchObject({ items: [], notCoverable: [{ missing: 50 }] });
  });

  it('says when a recipe has no steps', async () => {
    const recipe = svc.recipes.create({ name: 'Soup', servings: 2, ingredients: [] });
    expect(JSON.parse((await call('get_recipe', { id: recipe.id })).text).notice).toMatch(/no steps/);
    svc.recipes.update({ id: recipe.id, steps: [{ text: 'Boil water' }] });
    expect(JSON.parse((await call('get_recipe', { id: recipe.id })).text).notice).toBeUndefined();
  });

  it('handles non-food shopping items, product flags, completion and budget split over MCP', async () => {
    const added = JSON.parse((await call('add_shopping_item', { name: 'Piles AA', quantity: 1, nonFood: true, category: 'home' })).text);
    expect(added).toMatchObject({ name: 'Piles AA', category: 'home', isFood: false, trackStock: false, storeIn: null });

    const food = JSON.parse((await call('add_shopping_item', { name: 'Pommes', quantity: 1, unit: 'kg' })).text);
    await call('check_shopping_item', { id: added.id, checked: true, price: 6.5 });
    await call('check_shopping_item', { id: food.id, checked: true, price: 3.0 });

    const done = JSON.parse((await call('complete_shopping', { store: 'Super U' })).text);
    expect(done).toMatchObject({ movedToStock: 1, completedNonStock: 1 });
    expect(svc.stock.list().map((s) => s.name)).toEqual(['Pommes']);

    const updated = JSON.parse((await call('update_product', { product: 'Piles AA', trackStock: true })).text);
    expect(updated).toMatchObject({ isFood: false, trackStock: true });

    const summary = JSON.parse((await call('get_spending_summary', { from: '2000-01-01', to: '2099-12-31' })).text);
    expect(summary).toMatchObject({ foodCents: 300, nonFoodCents: 650 });

    const edited = JSON.parse(
      (await call('update_expense', { id: done.expenseId, store: 'Biocoop', note: 'Corrected', total: 10.0 })).text,
    );
    expect(edited).toMatchObject({ id: done.expenseId, store: 'Biocoop', note: 'Corrected', totalCents: 1000 });
  });
});
