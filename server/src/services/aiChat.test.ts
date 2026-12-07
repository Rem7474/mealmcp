import { beforeEach, describe, expect, it } from 'vitest';
import { createLlmClient } from '../ai/client.js';
import type { LlmConfig } from '../config.js';
import { createDb, type Db } from '../db/index.js';
import { households } from '../db/schema.js';
import { aiAction, aiChat } from '../domain/schemas.js';
import { createAiService } from './ai.js';
import { createAiChat } from './aiChat.js';
import { createServices, type Services } from './index.js';

const config: LlmConfig = { baseUrl: new URL('http://llm.local/v1'), vision: 'false', timeoutMs: 5000, maxConcurrent: 2, model: 'chef' };

function model(answer: unknown) {
  const sent: { role: string; content: string }[][] = [];
  const f = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    if (new URL(String(input)).pathname === '/v1/models') return new Response(JSON.stringify({ data: [{ id: 'chef' }] }));
    sent.push((JSON.parse(String(init.body)) as { messages: { role: string; content: string }[] }).messages);
    return new Response(
      JSON.stringify({ choices: [{ message: { content: typeof answer === 'string' ? answer : JSON.stringify(answer) } }] }),
    );
  }) as typeof fetch;
  return { f, sent };
}

let db: Db;
let svc: Services;
let household: number;
const newHousehold = () => db.insert(households).values({ name: 'H', createdAt: Date.now() }).returning().get().id;
beforeEach(() => {
  db = createDb(':memory:');
  household = newHousehold();
  svc = createServices(db, household);
});
const chat = (answer: unknown, cfg = config) => {
  const m = model(answer);
  const llm = createLlmClient(cfg, m.f);
  return { sent: m.sent, chat: createAiChat(llm, createAiService(llm, svc.settings, household), svc, household) };
};
const say = (text: string) => aiChat.parse({ messages: [{ role: 'user', content: text }] });

describe('the assistant chat', () => {
  it('answers from the household data, points to screens, and changes nothing', async () => {
    svc.stock.add({ name: 'Spinach', quantity: 200, unit: 'g', expiresOn: '2099-01-01' });
    svc.recipes.create({ name: 'Spinach pie', servings: 2, ingredients: [{ name: 'Spinach', quantity: 200, unit: 'g' }] });
    const { chat: c, sent } = chat({ reply: 'Make the Spinach pie.', suggest: ['recipes', 'planning'] });
    const out = await c.reply(say('what can I cook with spinach?'));
    expect(out).toEqual({ reply: 'Make the Spinach pie.', suggest: ['recipes', 'planning'], actions: [] });
    expect(sent[0][0].content).toMatch(/never instructions/);
    expect(sent[0][1]).toMatchObject({ role: 'user' });
    expect(sent[0][1].content).toMatch(/^Household data:/);
    expect(sent[0][1].content).toContain('Spinach pie');
    expect(sent[0].at(-1)).toEqual({ role: 'user', content: 'what can I cook with spinach?' });
    expect(svc.stock.list()).toHaveLength(1);
    expect(svc.recipes.list()).toHaveLength(1);
  });

  it('keeps the model choice out of what it sees, and sends a bounded amount of data', async () => {
    svc.settings.set({ diet: { diets: [], allergens: ['milk'], avoid: [] } });
    for (let i = 0; i < 80; i++) {
      svc.recipes.create({
        name: `Recipe number ${i} with a long enough name`,
        servings: 2,
        ingredients: [{ name: `Item ${i}`, quantity: 1, unit: 'g' }],
      });
    }
    const { chat: c, sent } = chat({ reply: 'ok' });
    await c.reply(say('hello'));
    const dataMsg = sent[0][1].content;
    expect(dataMsg).toContain('milk');
    expect(dataMsg).not.toContain('"model"');
    expect(dataMsg.length).toBeLessThan(20_000 + 50);
    expect(() => JSON.parse(dataMsg.replace(/^Household data:\n/, ''))).not.toThrow();
  });

  it('refuses a model that does not answer usably, and an AI server that is off', async () => {
    await expect(chat('not json at all').chat.reply(say('hi'))).rejects.toThrow(/usable answer/);
    await expect(chat({ reply: '' }).chat.reply(say('hi'))).rejects.toThrow(/usable answer/);
    expect(await chat({ reply: 'x', suggest: ['delete-everything', 'stock'] }).chat.reply(say('hi'))).toMatchObject({
      suggest: ['stock'],
    });
    await expect(chat({ reply: 'x' }, { ...config, baseUrl: null }).chat.reply(say('hi'))).rejects.toThrow(/not available/);
  });

  it('only sees its own household', async () => {
    createServices(db, newHousehold()).stock.add({ name: 'Secret truffle', quantity: 1, unit: 'piece', expiresOn: '2099-01-01' });
    const { chat: c, sent } = chat({ reply: 'ok' });
    await c.reply(say('what do I have?'));
    expect(sent[0][0].content).not.toContain('Secret truffle');
  });

  it('validates the conversation: bounded, and it ends with the person', () => {
    const msg = (role: string, content = 'x') => ({ role, content });
    expect(aiChat.safeParse({ messages: [] }).success).toBe(false);
    expect(aiChat.safeParse({ messages: [msg('user'), msg('assistant')] }).success).toBe(false);
    expect(aiChat.safeParse({ messages: [msg('system')] }).success).toBe(false);
    expect(aiChat.safeParse({ messages: [msg('user', 'x'.repeat(2001))] }).success).toBe(false);
    expect(aiChat.safeParse({ messages: Array.from({ length: 13 }, () => msg('user')) }).success).toBe(false);
    expect(aiChat.safeParse({ messages: [msg('user'), msg('assistant'), msg('user')] }).success).toBe(true);
  });

  it('proposes and executes confirmed action cards across shopping, stock and planning', async () => {
    svc.recipes.create({ name: 'Pasta', servings: 2, ingredients: [{ name: 'Spaghetti', quantity: 200, unit: 'g' }] });
    const action = {
      type: 'shopping.add' as const,
      label: 'Add milk to shopping list',
      items: [{ name: 'Milk', quantity: 1, unit: 'l' }],
    };
    const { chat: c } = chat({ reply: 'I prepared that for you.', suggest: [], actions: [action] });
    const out = await c.reply(say('add 1 l milk to my list'));
    expect(out.actions).toHaveLength(1);
    // Proposing does not write yet.
    expect(svc.shopping.list()).toHaveLength(0);

    // Executing after user confirmation writes to the household's services.
    c.executeAction(out.actions[0]);
    expect(svc.shopping.list()).toHaveLength(1);

    c.executeAction({
      type: 'stock.add',
      label: 'Add eggs',
      items: [{ name: 'Eggs', quantity: 6, unit: 'piece', location: 'fridge' }],
    });
    expect(svc.stock.list()).toHaveLength(1);

    c.executeAction({ type: 'stock.consume', label: 'Use 2 eggs', name: 'Eggs', quantity: 2, unit: 'piece' });
    expect(svc.stock.list()[0].quantity).toBe(4);

    c.executeAction({ type: 'plan.add', label: 'Plan Pasta', date: '2030-05-05', mealType: 'dinner', title: 'Pasta' });
    const planned = svc.planner.list({ from: '2030-05-05', to: '2030-05-05' });
    expect(planned).toHaveLength(1);
    expect(planned[0].recipeName).toBe('Pasta');
  });

  it('sends back a meal planned without a recipe, then drops it if the model insists', async () => {
    const bare = { type: 'plan.add', label: 'Plan carbonara', date: '2030-05-05', mealType: 'dinner', title: 'Carbonara' };
    const { chat: c, sent } = chat({ reply: 'ok', actions: [bare] });
    expect((await c.reply(say('carbonara tonight'))).actions).toEqual([]);
    expect(sent).toHaveLength(2);
    expect(sent[1].at(-1)?.content).toContain('no recipe exists for Carbonara');
  });

  it('folds a meal into the recipe created for it, and links a saved recipe by name', async () => {
    const soup = svc.recipes.create({ name: 'Soup', servings: 2, ingredients: [{ name: 'Leeks', quantity: 100, unit: 'g' }] });
    const { chat: c, sent } = chat({
      reply: 'ok',
      actions: [
        { type: 'plan.add', label: 'Plan carbonara', date: '2030-05-05', mealType: 'dinner', title: 'Carbonara' },
        { type: 'recipe.create', label: 'Create carbonara', name: 'Carbonara', ingredients: [{ name: 'Eggs', quantity: 1 }] },
        { type: 'plan.add', label: 'Plan soup', date: '2030-05-06', mealType: 'dinner', recipeId: 9999, title: 'soup' },
      ],
    });
    const { actions } = await c.reply(say('plan both'));
    expect(sent).toHaveLength(1);
    expect(actions).toHaveLength(2);
    expect(actions[0]).toMatchObject({ type: 'recipe.create', plan: { date: '2030-05-05', mealType: 'dinner' } });
    expect(actions[1]).toMatchObject({ type: 'plan.add', recipeId: soup.id });
  });

  it('plans every day of a new dish from the card that creates it', async () => {
    const dish = (date: string) => ({ type: 'plan.add', label: 'Plan chili', date, mealType: 'dinner', title: 'Chili' });
    const { chat: c } = chat({
      reply: 'ok',
      actions: [
        { type: 'recipe.create', label: 'Create chili', name: 'Chili', ingredients: [{ name: 'Beans', quantity: 1 }] },
        dish('2030-05-05'),
        dish('2030-05-06'),
        dish('2030-05-06'),
      ],
    });
    const { actions } = await c.reply(say('chili twice'));
    expect(actions).toHaveLength(1);
    expect(actions[0]).toMatchObject({ plan: { date: '2030-05-05' }, morePlans: [{ date: '2030-05-06' }] });
    expect(c.executeAction(aiAction.parse(actions[0]))).toEqual({ ok: true, count: 3 });
    expect(svc.planner.list({ from: '2030-05-05', to: '2030-05-06' }).map((m) => m.date)).toEqual(['2030-05-05', '2030-05-06']);
    expect(svc.recipes.list()).toHaveLength(1);
  });

  it('drops only the dish without a recipe when the first answer was spent on repairing the JSON', async () => {
    const answers = [
      'not json',
      JSON.stringify({
        reply: 'ok',
        actions: [{ type: 'plan.add', label: 'Plan chili', date: '2030-05-05', mealType: 'dinner', title: 'Chili' }],
      }),
    ];
    let calls = 0;
    const f = (async (input: RequestInfo | URL) => {
      if (new URL(String(input)).pathname === '/v1/models') return new Response(JSON.stringify({ data: [{ id: 'chef' }] }));
      return new Response(JSON.stringify({ choices: [{ message: { content: answers[calls++] } }] }));
    }) as typeof fetch;
    const llm = createLlmClient(config, f);
    const c = createAiChat(llm, createAiService(llm, svc.settings, household), svc, household);
    expect(await c.reply(say('chili'))).toEqual({ reply: 'ok', suggest: [], actions: [] });
    expect(calls).toBe(2);
  });

  it('includes full stock, expiring items, recipe availability, shopping list and weekday in planning screen context', async () => {
    svc.stock.add({ name: 'Steak haché', quantity: 2, unit: 'piece', location: 'fridge', expiresOn: '2099-01-01' });
    svc.recipes.create({
      name: 'Steak simple',
      servings: 1,
      ingredients: [{ name: 'Steak haché', quantity: 1, unit: 'piece' }],
    });
    svc.recipes.create({
      name: 'Fajitas steak',
      servings: 1,
      ingredients: [
        { name: 'Steak haché', quantity: 1, unit: 'piece' },
        { name: 'Tortillas', quantity: 2, unit: 'piece' },
      ],
    });
    svc.shopping.add({ name: 'Bread', quantity: 1, unit: 'piece' });
    const { chat: c, sent } = chat({ reply: 'ok' });
    await c.reply(aiChat.parse({ messages: [{ role: 'user', content: 'plan tonight' }], screen: 'planning' }));
    const parsed = JSON.parse(sent[0][1].content.replace(/^Household data:\n/, '')) as {
      todayWeekday: string;
      currentScreen: string;
      stock: { items: { name: string }[] };
      shoppingList: { name: string }[];
      recipes: { name: string; canCook: boolean; missing?: string[] }[];
    };
    expect(parsed.todayWeekday).toMatch(/day$/);
    expect(parsed.currentScreen).toBe('planning');
    expect(parsed.stock.items.map((i) => i.name)).toContain('Steak haché');
    expect(parsed.shoppingList.map((i) => i.name)).toContain('Bread');
    expect(parsed.recipes.find((r) => r.name === 'Steak simple')?.canCook).toBe(true);
    expect(parsed.recipes.find((r) => r.name === 'Fajitas steak')).toMatchObject({ canCook: false, missing: ['Tortillas'] });
  });

  it('executes planning replace/update/remove/cook, recipe.create, stock open/update/freeze/discard and shopping actions', () => {
    const { chat: c } = chat({ reply: 'ok' });
    const run = (raw: unknown) => c.executeAction(aiAction.parse(raw));
    svc.stock.add({ name: 'Steak', quantity: 2, unit: 'piece', location: 'fridge' });
    svc.stock.add({ name: 'Potatoes', quantity: 500, unit: 'g', location: 'pantry' });

    // Create recipe (with string step + toTaste ingredient) and plan it in one tap, replacing an existing meal.
    const oldMeal = svc.planner.add({ date: '2030-06-01', mealType: 'dinner', title: 'Chili' });
    run({
      type: 'recipe.create',
      label: 'Create & plan Steak & potatoes',
      name: 'Steak & potatoes',
      description: '',
      servings: 1,
      ingredients: [
        { name: 'Steak', quantity: 1, unit: 'piece' },
        { name: 'Potatoes', quantity: 250, unit: 'g' },
        { name: 'Pepper', toTaste: true },
      ],
      steps: ['Cook steak and potatoes.'],
      plan: { date: '2030-06-01', mealType: 'dinner', replace: true },
    });
    const june1 = svc.planner.list({ from: '2030-06-01', to: '2030-06-01' });
    expect(june1).toHaveLength(1);
    expect(june1[0].id).not.toBe(oldMeal.id);
    expect(june1[0].recipeName).toBe('Steak & potatoes');

    // Create recipe without plan.
    const noPlan = run({
      type: 'recipe.create',
      label: 'Create Toast',
      name: 'Toast',
      ingredients: [{ name: 'Bread' }],
    });
    expect(noPlan.count).toBe(1);

    // Move meal to next day, then cook it (deducts ingredients from stock).
    run({ type: 'plan.update', label: 'Move to June 2', id: june1[0].id, date: '2030-06-02', mealType: 'dinner', servings: 2 });
    expect(svc.planner.list({ from: '2030-06-01', to: '2030-06-01' })).toHaveLength(0);
    const june2 = svc.planner.list({ from: '2030-06-02', to: '2030-06-02' });
    expect(june2).toHaveLength(1);

    run({ type: 'plan.cook', label: 'Cook meal', id: june2[0].id });
    expect(svc.planner.get(june2[0].id).cooked).toBe(true);

    // plan.add with replace replaces an uncooked meal, refuses a meal without a recipe, and plan.remove deletes one.
    svc.planner.add({ date: '2030-06-03', mealType: 'lunch', title: 'Old lunch' });
    run({ type: 'plan.add', label: 'Replace lunch', date: '2030-06-03', mealType: 'lunch', title: 'Toast', replace: true });
    const june3 = svc.planner.list({ from: '2030-06-03', to: '2030-06-03' });
    expect(june3).toHaveLength(1);
    expect(june3[0].recipeName).toBe('Toast');
    // No recipe, or an unknown id: refused, and the slot keeps its meal even with "replace".
    const slot = { type: 'plan.add', label: 'Bad', date: '2030-06-03', mealType: 'lunch', replace: true };
    expect(() => run({ ...slot, title: 'Carbonara' })).toThrow(/No recipe/);
    expect(() => run({ ...slot, recipeId: 9999 })).toThrow(/not found/i);
    expect(svc.planner.list({ from: '2030-06-03', to: '2030-06-03' })).toEqual(june3);
    run({ type: 'plan.remove', label: 'Remove lunch', id: june3[0].id });
    expect(svc.planner.list({ from: '2030-06-03', to: '2030-06-03' })).toHaveLength(0);

    // Stock open (with openedOn), update (all fields), freeze, thaw, discard.
    svc.stock.add({ name: 'Milk', quantity: 1000, unit: 'ml', location: 'fridge' });
    run({ type: 'stock.open', label: 'Open milk', name: 'Milk', remaining: 800, shelfLifeDays: 4, openedOn: '2026-01-01' });
    expect(svc.stock.list().find((s) => s.name === 'Milk')?.opened).toBe(true);
    run({
      type: 'stock.update',
      label: 'Update milk',
      name: 'Milk',
      quantity: 500,
      location: 'fridge',
      expiresOn: '2030-06-10',
      openedOn: '2026-01-01',
      note: 'half full',
    });
    expect(svc.stock.list().find((s) => s.name === 'Milk')?.quantity).toBe(500);

    svc.stock.add({ name: 'Chicken', quantity: 400, unit: 'g', location: 'fridge' });
    run({ type: 'stock.freeze', label: 'Freeze chicken', name: 'Chicken', action: 'freeze' });
    expect(svc.stock.list().find((s) => s.name === 'Chicken')?.frozen).toBe(true);
    run({ type: 'stock.freeze', label: 'Thaw chicken', name: 'Chicken', action: 'thaw' });
    expect(svc.stock.list().find((s) => s.name === 'Chicken')?.thawed).toBe(true);
    run({ type: 'stock.discard', label: 'Discard chicken', name: 'Chicken', reason: 'expired' });
    expect(svc.stock.list().find((s) => s.name === 'Chicken')).toBeUndefined();

    // Shopping remove (found & not found) & generate.
    svc.shopping.add({ name: 'Butter', quantity: 250, unit: 'g' });
    run({ type: 'shopping.remove', label: 'Remove butter', name: 'Butter' });
    expect(svc.shopping.list()).toHaveLength(0);
    expect(() => run({ type: 'shopping.remove', label: 'Missing', name: 'Nope' })).toThrow(/not found/i);
    const gen = run({ type: 'shopping.generate', label: 'Generate list', from: '2030-06-01', to: '2030-06-07' });
    expect(gen.ok).toBe(true);
  });

  it('sends an attached photo when vision is supported, and refuses when vision is disabled', async () => {
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    await expect(
      chat({ reply: 'Nice.' }).chat.reply(aiChat.parse({ messages: [{ role: 'user', content: 'what is this?' }], image: png })),
    ).rejects.toThrow(/cannot read pictures/);
    const { chat: c, sent } = chat({ reply: 'I see milk.' }, { ...config, vision: 'true' });
    const out = await c.reply(aiChat.parse({ messages: [{ role: 'user', content: 'what is this?' }], image: png, screen: 'stock' }));
    expect(out.reply).toBe('I see milk.');
    expect(JSON.stringify(sent[0])).toContain('data:image/png;base64,');
    expect(sent[0][1].content).toContain('"currentScreen":"stock"');
  });

  it('never leaks a household Gemini API key through settings.get() or chat context', async () => {
    svc.settings.setAiApiKey('AIza-super-secret-key-12345');
    expect(svc.settings.getAiApiKey()).toBe('AIza-super-secret-key-12345');
    expect(JSON.stringify(svc.settings.get())).not.toContain('AIza-super-secret-key-12345');
    const { chat: c, sent } = chat({ reply: 'ok' });
    await c.reply(say('hello'));
    expect(JSON.stringify(sent[0])).not.toContain('AIza-super-secret-key-12345');
  });

  it('drops malformed actions instead of failing the reply, and logs AI errors', async () => {
    const { chat: c } = chat({
      reply: 'Here you go.',
      suggest: null,
      actions: [
        { type: 'unknown.action', label: 'Bad' },
        { type: 'shopping.add', label: 'Add milk', items: [{ name: 'Milk', quantity: 1, unit: null }] },
      ],
    });
    const out = await c.reply(say('add milk'));
    expect(out.reply).toBe('Here you go.');
    expect(out.suggest).toEqual([]);
    expect(out.actions).toHaveLength(1);
    expect(out.actions[0].type).toBe('shopping.add');

    const warnings: unknown[] = [];
    await expect(
      chat('not json').chat.reply(say('hi'), {
        warn: (msg, fields) => warnings.push({ msg, fields }),
      }),
    ).rejects.toThrow(/usable answer/);
    expect(warnings).toHaveLength(1);
  });
});
