import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockApi, renderApp } from '../test/utils';
import type { StockItem } from '../types';
import { EditStock, FreezeLine, Stock } from './Stock';

beforeEach(() => {
  try {
    localStorage.setItem('mealmcp.lang', 'en');
  } catch {}
});

const opened: StockItem = {
  id: 7,
  productId: 3,
  name: 'Tomato sauce',
  category: null,
  quantity: 300,
  unit: 'g',
  location: 'fridge',
  expiresOn: '2026-01-13',
  addedOn: '2026-01-01',
  approximate: false,
  packSize: 400,
  packCount: null,
  opened: true,
  openedOn: '2026-01-10',
  printedExpiresOn: '2026-02-01',
  dateKind: null,
  expiryState: 'ok',
  frozen: false,
  thawed: false,
  frozenOn: null,
  thawedOn: null,
  note: null,
  brand: null,
  pricePer: null,
  paidPer: null,
};

function script() {
  return mockApi({
    'GET /products': { status: 200, body: [] },
    'GET /products/3/prices': {
      status: 200,
      body: { productId: 3, name: 'Tomato sauce', per: null, count: 0, byStore: [], observations: [] },
    },
    'PATCH /stock/7': { status: 200, body: opened },
  });
}

describe('EditStock', () => {
  it('sends only the opening date when it is corrected, so the expiry is recomputed by the server', async () => {
    const { calls } = script();
    renderApp(<EditStock item={opened} onClose={() => {}} />);
    expect(screen.getByText(/Printed date/)).toBeInTheDocument();
    const field = screen.getByLabelText('Opened on');
    await userEvent.clear(field);
    await userEvent.type(field, '2026-01-05');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    const patch = calls.find((c) => c.method === 'PATCH');
    expect(patch?.body).toEqual({ location: 'fridge', openedOn: '2026-01-05' });
  });

  it('offers no opening date on a sealed line', () => {
    script();
    renderApp(<EditStock item={{ ...opened, opened: false, openedOn: null, printedExpiresOn: null }} onClose={() => {}} />);
    expect(screen.queryByLabelText('Opened on')).not.toBeInTheDocument();
  });
});

describe('EditStock date kind', () => {
  it('lets the date be marked as use-by and sends it', async () => {
    const { calls } = script();
    renderApp(<EditStock item={opened} onClose={() => {}} />);
    await userEvent.selectOptions(screen.getByLabelText('The date is'), 'use_by');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ location: 'fridge', dateKind: 'use_by' });
  });
});

describe('EditStock note and product sheet link', () => {
  it('saves the line note and exposes a link to open the product sheet', async () => {
    const { calls } = script();
    const openProduct = vi.fn();
    renderApp(<EditStock item={opened} onClose={() => {}} onOpenProduct={openProduct} />);
    await userEvent.type(screen.getByLabelText('Note'), 'for Sunday');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(calls.find((c) => c.method === 'PATCH' && c.path === '/stock/7')?.body).toEqual({ location: 'fridge', note: 'for Sunday' });
    await userEvent.click(screen.getByRole('button', { name: /Product sheet: Tomato sauce/ }));
    expect(openProduct).toHaveBeenCalledOnce();
  });
});

describe('Stock page loading', () => {
  it('says nothing is here only once the stock has loaded', async () => {
    let release: (r: { status: number; body: unknown }) => void = () => {};
    const pending = new Promise<{ status: number; body: unknown }>((resolve) => {
      release = resolve;
    });
    mockApi({ 'GET /stock': () => pending });
    renderApp(<Stock />);
    expect(screen.queryByText('Nothing here.')).toBeNull();
    release({ status: 200, body: [] });
    expect(await screen.findAllByText('Nothing here.')).toHaveLength(3);
  });
});

describe('FreezeLine', () => {
  it('freezes the whole line by default when left at full quantity', async () => {
    const { calls } = mockApi({ 'POST /stock/7/freeze': { status: 200, body: {} } });
    let closed = false;
    renderApp(<FreezeLine item={{ ...opened, quantity: 1000, unit: 'g' }} onClose={() => (closed = true)} />);
    const input = screen.getByLabelText('Quantity to freeze (g)');
    expect(input).toHaveValue('1000');
    await userEvent.click(screen.getByRole('button', { name: 'Freeze' }));
    expect(calls).toEqual([{ method: 'POST', path: '/stock/7/freeze', body: {} }]);
    await vi.waitFor(() => expect(closed).toBe(true));
  });

  it('sends the partial quantity when lowered, and flags refreeze on a thawed line', async () => {
    const { calls } = mockApi({ 'POST /stock/7/freeze': { status: 200, body: {} } });
    let closed = false;
    renderApp(<FreezeLine item={{ ...opened, quantity: 1000, unit: 'g', thawed: true }} onClose={() => (closed = true)} />);
    expect(screen.getByText(/already thawed/)).toBeInTheDocument();
    const input = screen.getByLabelText('Quantity to freeze (g)');
    await userEvent.clear(input);
    await userEvent.type(input, '300');
    await userEvent.click(screen.getByRole('button', { name: 'Freeze' }));
    expect(calls).toEqual([{ method: 'POST', path: '/stock/7/freeze', body: { quantity: 300, refreeze: true } }]);
    await vi.waitFor(() => expect(closed).toBe(true));
  });
});

describe('Add to stock with a barcode', () => {
  const base = {
    'GET /stock': { status: 200, body: [] },
    'GET /stock/alerts': { status: 200, body: { lowStock: [], opened: [], expiring: [] } },
    'GET /products': { status: 200, body: [] },
  };
  const openSheet = async () => {
    renderApp(<Stock />);
    await userEvent.click((await screen.findAllByRole('button', { name: 'Add to stock' }))[0]);
  };

  it('fills name, size and unit from the catalogue, counts packs with + and sends the code', async () => {
    const { calls } = mockApi({
      ...base,
      'GET /catalog/products/3017620422003?lang=en': {
        status: 200,
        body: {
          code: '3017620422003',
          known: null,
          hit: {
            code: '3017620422003',
            name: 'Tomato sauce',
            genericName: 'Sauce',
            brand: 'Panzani',
            brands: 'Panzani',
            packSize: { size: 400, unit: 'g', count: 1 },
          },
          suggestions: [],
        },
      },
      'POST /stock': { status: 201, body: {} },
    });
    await openSheet();
    await userEvent.type(screen.getByLabelText('Barcode'), '3017620422003{Enter}');
    expect(await screen.findByText(/Found in the catalogue: Tomato sauce/)).toBeInTheDocument();
    expect(screen.getByText(/Brand: Panzani/)).toBeInTheDocument();
    expect(screen.getByLabelText('Product')).toHaveValue('Tomato sauce');
    expect(screen.getByLabelText('Pack size')).toHaveValue('400');
    await userEvent.click(screen.getByRole('button', { name: 'One pack more' }));
    await userEvent.click(screen.getByRole('button', { name: 'One pack more' }));
    expect(screen.getByLabelText('Quantity')).toHaveValue('3');
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    const post = calls.find((c) => c.method === 'POST' && c.path === '/stock');
    expect(post?.body).toMatchObject({ name: 'Tomato sauce', barcode: '3017620422003', packSize: 400, packCount: 3, unit: 'g' });
  });

  it('offers the names the catalogue gives and the one of a product that already goes by it', async () => {
    mockApi({
      ...base,
      'GET /catalog/products/3017620422003?lang=en': {
        status: 200,
        body: {
          code: '3017620422003',
          known: null,
          hit: { code: '3017620422003', name: 'Napolitana', genericName: 'Tomato sauce', brand: null, brands: null, packSize: null },
          suggestions: [{ id: 3, name: 'Pasta sauce' }],
        },
      },
    });
    await openSheet();
    await userEvent.type(screen.getByLabelText('Barcode'), '3017620422003{Enter}');
    expect(await screen.findByRole('button', { name: 'Napolitana' })).toBeInTheDocument();
    expect(screen.getByLabelText('Product')).toHaveValue('Pasta sauce');
    await userEvent.click(screen.getByRole('button', { name: 'Napolitana' }));
    expect(screen.getByLabelText('Product')).toHaveValue('Napolitana');
  });

  it('leaves the fields to be typed when the catalogue cannot be reached, and keeps the code', async () => {
    const { calls } = mockApi({
      ...base,
      'GET /catalog/products/3017620422003?lang=en': { status: 400, body: { error: 'Open Food Facts cannot be reached right now.' } },
      'POST /stock': { status: 201, body: {} },
    });
    await openSheet();
    await userEvent.type(screen.getByLabelText('Barcode'), '3017620422003{Enter}');
    expect(await screen.findByText(/catalogue cannot be reached/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Product'), 'Flour');
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(calls.find((c) => c.method === 'POST' && c.path === '/stock')?.body).toMatchObject({ name: 'Flour', barcode: '3017620422003' });
  });

  it('recognises a known code without a catalogue answer and offers the known sizes of a product', async () => {
    mockApi({
      ...base,
      'GET /products': {
        status: 200,
        body: [
          {
            id: 3,
            name: 'Tomato sauce',
            aliases: [],
            minStock: null,
            defaultUnit: 'g',
            barcodes: [
              { code: '3017620422003', brand: null, packSize: 200, unit: 'g', label: null },
              { code: '3017620422010', brand: null, packSize: 400, unit: 'g', label: null },
            ],
          },
        ],
      },
      'GET /catalog/products/3017620422010?lang=en': {
        status: 200,
        body: {
          code: '3017620422010',
          known: { productId: 3, productName: 'Tomato sauce', packSize: 400, unit: 'g' },
          hit: null,
          suggestions: [],
        },
      },
    });
    await openSheet();
    await userEvent.type(screen.getByLabelText('Barcode'), '3017620422010{Enter}');
    expect(await screen.findByText(/Already one of your products: Tomato sauce/)).toBeInTheDocument();
    expect(screen.getByLabelText('Pack size')).toHaveValue('400');
    await userEvent.click(screen.getByRole('button', { name: '200 g' }));
    expect(screen.getByLabelText('Pack size')).toHaveValue('200');
    expect(screen.getByLabelText('Barcode')).toHaveValue('3017620422003');
  });
});

describe('Stock consume and waste summary', () => {
  it('consumes a product in FEFO order and renders waste reasons', async () => {
    const { calls } = mockApi({
      'GET /auth/me': {
        status: 200,
        body: { user: { id: 1, email: 'a@b.c', name: 'A', role: 'owner', householdId: 1, householdName: 'H', currency: 'EUR' } },
      },
      'GET /stock': {
        status: 200,
        body: [
          {
            id: 10,
            productId: 1,
            name: 'Flour',
            category: 'pantry',
            brand: null,
            unitPrice: null,
            priceUnit: null,
            pricePer: null,
            paidPer: null,
            quantity: 1000,
            unit: 'g',
            location: 'pantry',
            expiresOn: null,
            addedOn: '2026-11-01',
            approximate: false,
            packSize: null,
            packCount: null,
            opened: false,
            openedOn: null,
            frozen: false,
            frozenOn: null,
            thawed: false,
            thawedOn: null,
            dateKind: null,
            printedExpiresOn: null,
            expiryState: 'ok',
            note: null,
          },
        ],
      },
      'GET /stock/alerts': { status: 200, body: { lowStock: [], opened: [], expiring: [], toDiscard: [] } },
      'GET /products': { status: 200, body: [{ id: 1, name: 'Flour', defaultUnit: 'g', aliases: [], barcodes: [] }] },
      'GET /waste': {
        status: 200,
        body: {
          from: '2026-11-01',
          to: '2026-12-01',
          totalCostCents: 350,
          itemsThrownAway: 2,
          unpricedItems: 0,
          byProduct: [{ name: 'Milk', unit: 'ml', quantity: 500, costCents: 150, times: 1 }],
          byReason: [{ reason: 'expired', count: 2, costCents: 350 }],
          byMonth: [{ month: '2026-11', count: 2, costCents: 350 }],
        },
      },
      'POST /stock/consume': { status: 200, body: { shortfall: 0, unit: 'g' } },
    });

    renderApp(<Stock />);
    expect(await screen.findByText(/Expired \(2/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Use from stock' }));
    await userEvent.type(screen.getByRole('combobox', { name: 'Product' }), 'Flour');
    await userEvent.type(screen.getByLabelText('Quantity'), '250');
    await userEvent.click(screen.getByRole('button', { name: 'Deduct' }));

    const consume = calls.find((c) => c.method === 'POST' && c.path === '/stock/consume');
    expect(consume?.body).toEqual({ name: 'Flour', quantity: 250, unit: 'g' });
  });

  it('groups opened and sealed lots of the same product with opened first, total, and compact actions', async () => {
    const base = {
      productId: 5,
      name: 'Crème liquide',
      category: 'dairy',
      brand: null,
      unitPrice: 0.435,
      priceUnit: 'ml',
      pricePer: { main: { cents: 435, per: 'l' }, alt: null },
      paidPer: null,
      unit: 'ml',
      location: 'fridge',
      expiresOn: null,
      addedOn: '2026-11-20',
      approximate: false,
      frozen: false,
      frozenOn: null,
      thawed: false,
      thawedOn: null,
      dateKind: null,
      printedExpiresOn: null,
      expiryState: 'none',
      note: null,
    };
    mockApi({
      'GET /auth/me': {
        status: 200,
        body: { user: { id: 1, email: 'a@b.c', name: 'A', role: 'owner', householdId: 1, householdName: 'H', currency: 'EUR' } },
      },
      'GET /stock': {
        status: 200,
        body: [
          { ...base, id: 1, quantity: 200, packSize: 200, packCount: 1, opened: false, openedOn: null },
          { ...base, id: 2, quantity: 120, packSize: 200, packCount: null, opened: true, openedOn: '2026-11-24' },
        ],
      },
      'GET /stock/alerts': { status: 200, body: { lowStock: [], opened: [], expiring: [], toDiscard: [] } },
      'GET /products': { status: 200, body: [{ id: 5, name: 'Crème liquide', defaultUnit: 'ml', aliases: [], barcodes: [] }] },
      'GET /waste': {
        status: 200,
        body: {
          from: '2026-11-01',
          to: '2026-12-01',
          totalCostCents: 0,
          itemsThrownAway: 0,
          unpricedItems: 0,
          byProduct: [],
          byReason: [],
          byMonth: [],
        },
      },
    });

    renderApp(<Stock />);
    // Product name appears once in the shared group header as a button, with combined total 320 ml.
    expect(await screen.findAllByRole('button', { name: 'Crème liquide' })).toHaveLength(1);
    expect(screen.getByText('320 ml')).toBeInTheDocument();
    expect(screen.getByText(/of 200 ml/)).toBeInTheDocument();

    // Opened lot appears before sealed lot in DOM order.
    const openedLot = screen.getByText(/Opened /);
    const sealedLot = screen.getByText('1 × 200 ml');
    expect(openedLot.compareDocumentPosition(sealedLot) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // Row actions do not duplicate product editing or split freeze into two items.
    expect(screen.queryByRole('button', { name: 'Freeze part of Crème liquide', hidden: true })).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Edit Crème liquide', hidden: true })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Freeze Crème liquide', hidden: true })).toHaveLength(2);

    // Mobile location tabs let users focus on a single storage location.
    const tabs = screen.getByRole('tablist', { name: 'Location' });
    await userEvent.click(screen.getByRole('tab', { name: /Freezer/ }));
    expect(tabs).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Crème liquide' })).toBeNull();
    await userEvent.click(screen.getByRole('tab', { name: /Fridge/ }));
    expect(screen.getByRole('button', { name: 'Crème liquide' })).toBeInTheDocument();
  });
});
