import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { addDays, today, weekStart } from '../format';
import { mockApi, renderApp } from '../test/utils';
import { Accordion } from '../ui';
import { UndoHost } from '../undo';
import { Planning } from './Planning';

beforeEach(() => {
  try {
    localStorage.setItem('mealmcp.lang', 'en');
  } catch {}
});

function scriptWeek(meals: unknown[], insights: unknown[] = []) {
  const from = weekStart(today());
  const to = addDays(from, 6);
  const range = `from=${from}&to=${to}`;
  return mockApi({
    [`GET /plan?${range}`]: { status: 200, body: meals },
    [`GET /plan/slots?${range}`]: { status: 200, body: [] },
    [`GET /budget/plan-cost?${range}`]: { status: 200, body: { totalCents: 0, incompleteMeals: 0, meals: insights } },
    'GET /settings': { status: 200, body: {} },
    'GET /recipes/suggest?withinDays=5&limit=3': { status: 200, body: { expiring: [], suggestions: [] } },
    'GET /budget/status': { status: 200, body: { budgetCents: null } },
    'GET /recipes?search=&tag=': { status: 200, body: [] },
  });
}

describe('Planning', () => {
  it('says when an ingredient will be past its date, without counting it as missing', async () => {
    const meal = { id: 1, date: today(), mealType: 'lunch', recipeId: 10, recipeName: 'Skyr bowl', title: null, servings: 1 };
    const insight = { id: 1, costCents: null, unpricedIngredients: [], missingEquipment: [] };
    scriptWeek([{ ...meal, cooked: false }], [{ ...insight, canCook: false, missing: [], expiring: ['Skyr'] }]);
    renderApp(<Planning />);
    expect((await screen.findAllByText('Past its date by then: Skyr')).length).toBeGreaterThan(0);
    expect(screen.queryByText(/missing/)).toBeNull();
  });

  it('shows a free-text meal in full instead of truncating its title', async () => {
    scriptWeek([
      {
        id: 1,
        date: today(),
        mealType: 'lunch',
        recipeId: null,
        recipeName: null,
        title: 'Restaurant with friends',
        servings: 4,
        cooked: false,
      },
    ]);
    renderApp(<Planning />);
    const [title] = await screen.findAllByText('Restaurant with friends');
    expect(title.className).not.toContain('truncate');
  });

  it('offers a floating add button on phones that opens the meal form', async () => {
    scriptWeek([]);
    renderApp(<Planning />);
    const fab = (await screen.findAllByRole('button', { name: 'Plan a meal' })).find((b) => b.className.includes('fixed'));
    expect(fab).toBeDefined();
    expect(fab?.className).toContain('sm:hidden');
    await userEvent.click(fab as HTMLElement);
    expect(screen.getByLabelText('Date')).toBeInTheDocument();
  });

  it('restores the empty slot immediately when a meal is removed and brings it back on undo', async () => {
    scriptWeek([
      {
        id: 1,
        date: today(),
        mealType: 'lunch',
        recipeId: 10,
        recipeName: 'Pasta Carbonara',
        title: null,
        servings: 2,
        cooked: false,
      },
    ]);
    renderApp(
      <>
        <Planning />
        <UndoHost />
      </>,
    );
    await screen.findAllByText('Pasta Carbonara');
    // 7 days × 2 default rows (lunch, dinner) minus the 1 planned meal = 13 empty slot buttons.
    expect(screen.getAllByRole('button', { name: /(Lunch|Dinner): to plan/ })).toHaveLength(13);

    const [removeBtn] = screen.getAllByRole('button', { name: 'Remove', hidden: true });
    fireEvent.click(removeBtn);

    // Meal disappears from both desktop and mobile views, and the desktop slot immediately shows its "+" button.
    expect(screen.queryByText('Pasta Carbonara')).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /(Lunch|Dinner): to plan/ })).toHaveLength(14);
    const todaySection = document.getElementById(`day-${today()}`) as HTMLElement;
    expect(within(todaySection).getByText('Nothing planned')).toBeInTheDocument();

    // Clicking Undo restores the meal and removes the extra empty slot button.
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(screen.getAllByText('Pasta Carbonara').length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: /(Lunch|Dinner): to plan/ })).toHaveLength(13);
  });
});

describe('Accordion', () => {
  it('folds its body behind the summary', () => {
    renderApp(
      <Accordion summary="Options">
        <p>Body</p>
      </Accordion>,
    );
    const details = screen.getByText('Options').closest('details') as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(within(details).getByText('Body')).toBeInTheDocument();
  });
});
