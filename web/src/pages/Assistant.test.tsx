import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { mockApi, renderApp } from '../test/utils';
import { Assistant } from './Assistant';
import { Home } from './Home';

beforeEach(() => {
  try {
    localStorage.setItem('mealmcp.lang', 'en');
    sessionStorage.clear();
  } catch {}
});

const on = { status: 200, body: { enabled: true, reachable: true, text: true, textModel: 'm', visionModel: null, vision: 'unknown' } };
const off = { status: 200, body: { enabled: false, reachable: false, text: false, textModel: null, visionModel: null, vision: 'no' } };
const home = { status: 200, body: { today: '2030-01-07', cards: [], budget: null } };

describe('Assistant', () => {
  it('sends the whole conversation, shows the answer and offers the screens it points to', async () => {
    const { calls } = mockApi({
      'POST /ai/chat': { status: 200, body: { reply: 'Cook the soup.', suggest: ['recipes'] } },
    });
    renderApp(<Assistant onClose={() => {}} />);
    await userEvent.type(screen.getByLabelText('Your question'), 'what now?');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('Cook the soup.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open Recipes' })).toBeInTheDocument();
    expect(calls.find((c) => c.path === '/ai/chat')?.body).toEqual({ messages: [{ role: 'user', content: 'what now?' }] });

    await userEvent.type(screen.getByLabelText('Your question'), 'and tomorrow?');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    await screen.findAllByText('The assistant is thinking…').catch(() => []);
    const second = calls.filter((c) => c.path === '/ai/chat')[1]?.body as { messages: { role: string }[] };
    expect(second.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
  });

  it('says when the assistant could not answer, and keeps the question', async () => {
    mockApi({ 'POST /ai/chat': { status: 400, body: { error: 'The AI server is not available for this household' } } });
    renderApp(<Assistant onClose={() => {}} />);
    await userEvent.type(screen.getByLabelText('Your question'), 'hello');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('not available');
    expect(screen.getByText('hello')).toBeInTheDocument();
  });

  it('tries the same question again without repeating it', async () => {
    const { calls } = mockApi({ 'POST /ai/chat': { status: 400, body: { error: 'The AI server is not available for this household' } } });
    renderApp(<Assistant onClose={() => {}} />);
    await userEvent.type(screen.getByLabelText('Your question'), 'hello');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    await screen.findByRole('button', { name: 'Try again' });
    const asked = calls.filter((c) => c.path === '/ai/chat');
    expect(asked).toHaveLength(2);
    expect(asked[1]?.body).toEqual(asked[0]?.body);
    expect(screen.getAllByText('hello')).toHaveLength(1);
  });

  it('shows quick prompts and confirms a proposed action card in one tap', async () => {
    const action = {
      type: 'shopping.add' as const,
      label: 'Add milk to list',
      items: [{ name: 'Milk', quantity: 1, unit: 'l' }],
    };
    const { calls } = mockApi({
      'GET /ai/status': on,
      'POST /ai/chat': { status: 200, body: { reply: 'Ready to add.', suggest: [], actions: [action] } },
      'POST /ai/actions/execute': { status: 200, body: { ok: true, count: 1 } },
    });
    renderApp(<Assistant screen="shopping" onClose={() => {}} />);
    await userEvent.click(screen.getByRole('button', { name: 'Add essentials to shopping list' }));
    expect(await screen.findByText('Add milk to list')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(await screen.findByText('Done')).toBeInTheDocument();
    expect(calls.find((c) => c.path === '/ai/actions/execute')?.body).toEqual(action);
  });

  it('renders localized details for planning, recipe and stock actions', async () => {
    const actions = [
      { type: 'plan.remove' as const, label: 'Remove yesterday dinner', id: 12 },
      {
        type: 'recipe.create' as const,
        label: 'Create & plan Steak & mash',
        name: 'Steak & mash',
        ingredients: [
          { name: 'Steak', quantity: 1, unit: 'piece' },
          { name: 'Potatoes', quantity: 250, unit: 'g' },
        ],
        plan: { date: '2030-06-01', mealType: 'dinner' as const, replace: true },
      },
      { type: 'stock.open' as const, label: 'Open steak pack', name: 'Steak', openedOn: '2030-05-30' },
    ];
    const { calls } = mockApi({
      'GET /ai/status': on,
      'POST /ai/chat': { status: 200, body: { reply: 'Prepared 3 actions.', suggest: ['planning'], actions } },
      'POST /ai/actions/execute': { status: 200, body: { ok: true, count: 1 } },
    });
    renderApp(<Assistant screen="planning" onClose={() => {}} />);
    await userEvent.type(screen.getByLabelText('Your question'), 'fix tonight');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('Remove meal #12')).toBeInTheDocument();
    expect(screen.getByText('2030-06-01 · Dinner · 2 ingredients · replaces existing')).toBeInTheDocument();
    expect(screen.getByText('Open Steak · 2030-05-30')).toBeInTheDocument();

    // Confirming an action reports it in the next turn's assistant context so it isn't re-proposed.
    await userEvent.click(screen.getAllByRole('button', { name: 'Confirm' })[0]);
    expect(await screen.findByText('Done')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Your question'), 'another recipe');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    const second = calls.filter((c) => c.path === '/ai/chat')[1]?.body as { messages: { role: string; content: string }[] };
    expect(second.messages[1].content).toContain('[Applied: Remove yesterday dinner]');
  });
});

describe('Home and the assistant', () => {
  it('shows every day of a new dish, and explains a meal that has no recipe', async () => {
    const actions = [
      {
        type: 'recipe.create' as const,
        label: 'Create chili',
        name: 'Chili',
        ingredients: [{ name: 'Beans', quantity: 1 }],
        plan: { date: '2030-05-05', mealType: 'dinner' as const },
        morePlans: [{ date: '2030-05-06', mealType: 'lunch' as const }],
      },
    ];
    mockApi({
      'GET /ai/status': on,
      'POST /ai/chat': { status: 200, body: { reply: 'Chili twice.', suggest: [], actions } },
      'POST /ai/actions/execute': { status: 400, body: { error: 'No recipe matches this meal: create the recipe first' } },
    });
    renderApp(<Assistant onClose={() => {}} />);
    await userEvent.type(screen.getByLabelText('Your question'), 'chili');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText(/2030-05-05 · Dinner, 2030-05-06 · Lunch/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No recipe matches this meal: create the recipe first.');
  });

  it('offers the conversation only when the AI server is usable', async () => {
    mockApi({ 'GET /next-actions': home, 'GET /ai/status': on });
    const { unmount } = renderApp(<Home />);
    expect(await screen.findByRole('button', { name: 'Ask the assistant' })).toBeInTheDocument();
    unmount();
    mockApi({ 'GET /next-actions': home, 'GET /ai/status': off });
    renderApp(<Home />);
    await screen.findByText('Nothing needs your attention right now.');
    expect(screen.queryByRole('button', { name: 'Ask the assistant' })).toBeNull();
  });
});
