import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { monthStart, today } from '../format';
import { mockApi, renderApp } from '../test/utils';
import type { User } from '../types';
import { Budget } from './Budget';

beforeEach(() => {
  try {
    localStorage.setItem('mealmcp.lang', 'en');
  } catch {}
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
});

const user: User = { id: 1, email: 'a@b.c', name: 'Alex', role: 'owner', householdId: 1, householdName: 'Home', currency: 'EUR' };

describe('Budget', () => {
  it('renders month status, edits monthly budget, and records an itemized expense', async () => {
    const now = today();
    const from = monthStart(now);
    const { calls } = mockApi({
      'GET /auth/me': { status: 200, body: { user } },
      'GET /budget/status': {
        status: 200,
        body: {
          month: now.slice(0, 7),
          currency: 'EUR',
          budgetCents: 40000,
          spentCents: 12000,
          remainingCents: 28000,
          projectedCents: 35000,
        },
      },
      [`GET /budget/summary?from=${from}&to=${now}`]: {
        status: 200,
        body: {
          from,
          to: now,
          totalCents: 12000,
          expenseCount: 2,
          foodCents: 10000,
          nonFoodCents: 2000,
          notItemisedCents: 0,
          byCategory: [{ category: 'produce', totalCents: 10000 }],
          byStore: [{ store: 'Biocoop', totalCents: 12000 }],
          byMonth: [],
        },
      },
      'GET /expenses': {
        status: 200,
        body: [{ id: 5, date: now, store: 'Biocoop', totalCents: 4500, itemCount: 1, note: 'Weekly' }],
      },
      'GET /expenses/5': {
        status: 200,
        body: {
          id: 5,
          date: now,
          store: 'Biocoop',
          totalCents: 4500,
          note: 'Weekly',
          items: [{ id: 1, name: 'Apples', quantity: 2, unit: 'kg', priceCents: 500 }],
        },
      },
      'GET /products': { status: 200, body: [] },
      'GET /prices': { status: 200, body: [] },
      'PUT /budget': { status: 200, body: {} },
      'POST /expenses': { status: 201, body: {} },
      'DELETE /expenses/5': { status: 204 },
    });

    renderApp(<Budget user={user} />);
    expect(await screen.findByText('Biocoop')).toBeInTheDocument();

    // Expand an expense row to inspect its itemized lines.
    await userEvent.click(screen.getByRole('button', { name: /Biocoop/ }));
    expect(await screen.findByText(/Apples/)).toBeInTheDocument();

    // Open budget editor Sheet and save a new budget.
    await userEvent.click(screen.getByRole('button', { name: 'Edit budget and currency' }));
    const monthly = screen.getByLabelText('Monthly budget');
    await userEvent.clear(monthly);
    await userEvent.type(monthly, '500');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'PUT' && c.path === '/budget')?.body).toEqual({ monthly: 500, currency: 'EUR' }),
    );

    // Add an itemized expense with addToStock.
    await userEvent.click((await screen.findAllByRole('button', { name: 'Record a purchase' }))[0]);
    await userEvent.type(screen.getByLabelText('Total'), '15.50');
    await userEvent.click(screen.getByRole('button', { name: 'Add line' }));
    await userEvent.type(screen.getByPlaceholderText('Product'), 'Milk');
    await userEvent.type(screen.getByLabelText('Price'), '2.50');
    await userEvent.click(screen.getByLabelText('Also add lines with a quantity to stock'));
    await userEvent.click(screen.getByRole('button', { name: 'Record' }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'POST' && c.path === '/expenses')?.body).toMatchObject({
        total: 15.5,
        addToStock: true,
        location: 'pantry',
        items: [{ name: 'Milk', price: 2.5 }],
      }),
    );

    // Delete an expense using ConfirmDialog.
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    const confirmDialog = screen.getByRole('dialog', { hidden: true });
    fireEvent.click(within(confirmDialog).getByRole('button', { name: 'Delete', hidden: true }));
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE' && c.path === '/expenses/5')).toBe(true));
  });
});
