import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { mockApi, renderApp } from '../test/utils';
import type { Product } from '../types';
import { ProductSheet } from './ProductSheet';

const product: Product = {
  id: 7,
  name: 'Chickpeas',
  category: 'pantry',
  defaultUnit: 'g',
  minStock: 200,
  unitPrice: null,
  priceUnit: null,
  pricePer: null,
  isStaple: false,
  isFood: true,
  trackStock: true,
  gramsPerPiece: null,
  gramsPerMl: null,
  suggestedCategory: 'pantry',
  drainedRatio: 0.625,
  openedShelfLifeDays: 3,
  frozenShelfLifeDays: null,
  thawedShelfLifeDays: null,
  brand: null,
  barcode: null,
  barcodes: [],
  aliases: ['Garbanzo'],
  nutrition: null,
};

describe('ProductSheet', () => {
  it('says when the pack size was set by hand', () => {
    mockApi({});
    renderApp(<ProductSheet product={{ ...product, buyPackSize: 400, buyPackUnit: 'g', buyPackSource: 'manual' }} onClose={() => {}} />);
    expect(screen.getByText(/Set by hand: purchases keep it/)).toBeInTheDocument();
  });

  it('saves unified product settings and allows setting a first price on an unpriced product', async () => {
    const { calls } = mockApi({
      'GET /auth/me': {
        status: 200,
        body: {
          user: { id: 1, email: 'a@b.c', name: 'A', role: 'owner', householdId: 1, householdName: 'H', currency: 'EUR' },
          registrationOpen: false,
        },
      },
      'GET /products/7': {
        status: 200,
        body: {
          stock: { total: 400, unit: 'g', plenty: false, lines: [] },
          waste: { times: 1, totalCostCents: 150 },
          usedInRecipes: [{ id: 3, name: 'Hummus' }],
        },
      },
      'GET /products/7/prices': {
        status: 200,
        body: {
          productId: 7,
          name: 'Chickpeas',
          per: null,
          latestCents: null,
          averageCents: null,
          minCents: null,
          maxCents: null,
          trend: null,
          count: 0,
          alternative: null,
          byStore: [],
          cheapestStore: null,
          high: false,
          freeform: null,
          observations: [],
        },
      },
      'PATCH /products/7': { status: 200, body: product },
      'POST /products/price': { status: 200, body: product },
    });

    let closed = false;
    renderApp(
      <ProductSheet
        product={product}
        onClose={() => {
          closed = true;
        }}
      />,
    );

    await userEvent.type(screen.getByLabelText('Brand'), 'Bonduelle');
    await userEvent.click(screen.getByLabelText('Always at home'));
    await userEvent.click(screen.getByLabelText('Bought loose (never rounded up to a pack)'));
    await userEvent.selectOptions(screen.getByLabelText('Usual place'), 'pantry');
    expect(await screen.findByText('In stock: 400 g')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Hummus' })).toHaveAttribute('href', '#recipes/3');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    const patch = calls.find((c) => c.method === 'PATCH' && c.path === '/products/7')?.body as Record<string, unknown>;
    expect(patch).toMatchObject({
      brand: 'Bonduelle',
      staple: true,
      category: 'pantry',
      minStock: 200,
      openedShelfLifeDays: 3,
      buyLoose: true,
      defaultLocation: 'pantry',
    });
    expect(closed).toBe(true);

    await userEvent.type(screen.getByPlaceholderText('0.00'), '2,50');
    await userEvent.type(screen.getByLabelText('Shop (optional)'), 'Biocoop');
    await userEvent.click(screen.getByRole('button', { name: 'Set price' }));
    const priceCall = calls.find((c) => c.method === 'POST' && c.path === '/products/price')?.body as Record<string, unknown>;
    expect(priceCall).toMatchObject({ name: 'Chickpeas', price: 2.5, quantity: 1, unit: 'g', store: 'Biocoop' });
  });

  it('looks up a barcode on Open Food Facts, prefills fields, and saves nutrition on click', async () => {
    const { calls } = mockApi({
      'GET /auth/me': {
        status: 200,
        body: {
          user: { id: 1, email: 'a@b.c', name: 'A', role: 'owner', householdId: 1, householdName: 'H', currency: 'EUR' },
          registrationOpen: false,
        },
      },
      'GET /settings': { status: 200, body: { nutrition: { enabled: true } } },
      'GET /products/7': {
        status: 200,
        body: { product, stock: [], stockTotals: [], price: null, waste: { count: 0, totalCents: 0 }, usedInRecipes: [] },
      },
      'GET /products/7/prices': {
        status: 200,
        body: {
          productId: 7,
          name: 'Chickpeas',
          per: null,
          latestCents: null,
          averageCents: null,
          minCents: null,
          maxCents: null,
          trend: null,
          count: 0,
          alternative: null,
          byStore: [],
          cheapestStore: null,
          high: false,
          freeform: null,
          observations: [],
        },
      },
      'GET /catalog/products/3017620422003?lang=en&refresh=true': {
        status: 200,
        body: {
          code: '3017620422003',
          known: null,
          hit: {
            code: '3017620422003',
            name: 'Pois chiches bio',
            genericName: null,
            brand: 'Bonduelle',
            brands: 'Bonduelle',
            packSize: { size: 400, unit: 'g', count: 3 },
            per100: { kcal: 120, protein: 7 },
          },
          suggestions: [],
        },
      },
      'PUT /products/7/nutrition': { status: 200, body: product },
    });

    renderApp(<ProductSheet product={product} onClose={() => {}} />);

    await userEvent.type(screen.getByLabelText('Barcode'), '3017620422003');
    await userEvent.click(screen.getByRole('button', { name: 'Look up on Open Food Facts' }));

    expect(await screen.findByText('Pois chiches bio · Bonduelle')).toBeInTheDocument();
    expect(screen.getByLabelText('Brand')).toHaveValue('Bonduelle');
    expect(screen.getByLabelText('Usual pack size')).toHaveValue('1200'); // three of 400 g, sold together
    await userEvent.click(screen.getByRole('button', { name: 'Use name “Pois chiches bio”' }));
    expect(screen.getByLabelText('Name')).toHaveValue('Pois chiches bio');
    await userEvent.click(screen.getByRole('button', { name: 'Save nutrition' }));

    const nutCall = calls.find((c) => c.method === 'PUT' && c.path === '/products/7/nutrition')?.body as Record<string, unknown>;
    expect(nutCall).toEqual({ code: '3017620422003', lang: 'en' });
  });

  it('displays existing nutrition values and updates them when clicking Use from barcode/search', async () => {
    const withBarcode: Product = {
      ...product,
      barcode: '3017620422003',
      barcodes: [{ code: '3017620422003', brand: 'Bonduelle', packSize: 400, unit: 'g', label: 'Pois chiches bio' }],
      nutrition: { per100: { kcal: 110, protein: 6.5 }, source: 'manual' },
    };
    const updatedProduct: Product = {
      ...withBarcode,
      nutrition: {
        per100: { kcal: 120, protein: 7, carbs: 18, fat: 2.1 },
        source: 'openfoodfacts',
        code: '3017620422003',
        label: 'Pois chiches bio · Bonduelle',
      },
    };
    const { calls } = mockApi({
      'GET /auth/me': {
        status: 200,
        body: {
          user: { id: 1, email: 'a@b.c', name: 'A', role: 'owner', householdId: 1, householdName: 'H', currency: 'EUR' },
          registrationOpen: false,
        },
      },
      'GET /settings': { status: 200, body: { nutrition: { enabled: true } } },
      'GET /products/7': {
        status: 200,
        body: { stock: { total: 400, unit: 'g', plenty: false, lines: [] }, waste: { times: 0, totalCostCents: 0 }, usedInRecipes: [] },
      },
      'GET /products/7/prices': {
        status: 200,
        body: {
          productId: 7,
          name: 'Chickpeas',
          per: null,
          latestCents: null,
          averageCents: null,
          minCents: null,
          maxCents: null,
          trend: null,
          count: 0,
          alternative: null,
          byStore: [],
          cheapestStore: null,
          high: false,
          freeform: null,
          observations: [],
        },
      },
      'GET /catalog/products/3017620422003?lang=en&refresh=true': {
        status: 200,
        body: {
          code: '3017620422003',
          known: null,
          hit: {
            code: '3017620422003',
            name: 'Pois chiches bio',
            genericName: null,
            brand: 'Bonduelle',
            brands: 'Bonduelle',
            packSize: { size: 400, unit: 'g', count: 1 },
            per100: { kcal: 120, protein: 7, carbs: 18, fat: 2.1 },
          },
          suggestions: [],
        },
      },
      'PUT /products/7/nutrition': { status: 200, body: updatedProduct },
    });

    renderApp(<ProductSheet product={withBarcode} onClose={() => {}} />);

    expect(await screen.findByText(/110 kcal · P 6\.5 \(typed by hand\)/)).toBeInTheDocument();
    expect(screen.getByText('Protein (g)')).toBeInTheDocument();
    expect(screen.getByText('Carbs (g)')).toBeInTheDocument();
    expect(screen.getByLabelText('Calories per 100 g of Chickpeas')).toHaveValue('110');
    expect(screen.getByLabelText('Protein per 100 g of Chickpeas')).toHaveValue('6.5');

    await userEvent.click(screen.getByRole('button', { name: /From barcode 3017620422003/ }));
    expect(await screen.findByText('Pois chiches bio · Bonduelle')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Use' }));

    const nutCall = calls.find((c) => c.method === 'PUT' && c.path === '/products/7/nutrition')?.body as Record<string, unknown>;
    expect(nutCall).toEqual({ code: '3017620422003', lang: 'en' });

    expect(await screen.findByText(/120 kcal · P 7 · G 18 · L 2\.1 \(Pois chiches bio · Bonduelle\)/)).toBeInTheDocument();
    expect(screen.getByLabelText('Calories per 100 g of Chickpeas')).toHaveValue('120');
    expect(screen.getByLabelText('Carbs per 100 g of Chickpeas')).toHaveValue('18');
    expect(screen.queryByRole('button', { name: 'Use' })).not.toBeInTheDocument();
  });

  it('shows unit price history, cheapest shop, high-price warning, and free-form note', async () => {
    const history = (extra: object) => ({
      status: 200,
      body: {
        productId: 7,
        name: 'Chickpeas',
        per: 'kg',
        latestCents: 300,
        averageCents: 233,
        minCents: 200,
        maxCents: 300,
        trend: 'up',
        count: 3,
        alternative: null,
        byStore: [{ store: 'Leclerc', latestCents: 200, averageCents: 200, count: 1 }],
        observations: [{ id: 1, date: '2030-03-05', store: 'Leclerc', source: 'receipt', cents: 200 }],
        cheapestStore: 'Leclerc',
        high: true,
        freeform: null,
        ...extra,
      },
    });
    mockApi({
      'GET /products/7': {
        status: 200,
        body: { stock: { total: 0, unit: 'g', plenty: false, lines: [] }, waste: { times: 0, totalCostCents: 0 }, usedInRecipes: [] },
      },
      'GET /products/7/prices': history({}),
    });

    const { unmount } = renderApp(<ProductSheet product={product} onClose={() => {}} />);
    expect(await screen.findByText('Rising')).toBeInTheDocument();
    expect(screen.getByText('Cheapest at Leclerc')).toBeInTheDocument();
    expect(screen.getByText(/Well above its usual price/)).toBeInTheDocument();
    unmount();

    mockApi({
      'GET /products/7': {
        status: 200,
        body: { stock: { total: 0, unit: 'g', plenty: false, lines: [] }, waste: { times: 0, totalCostCents: 0 }, usedInRecipes: [] },
      },
      'GET /products/7/prices': history({
        per: null,
        cheapestStore: null,
        high: false,
        freeform: { unit: 'can', latestCents: 180, trend: 'up' },
      }),
    });
    renderApp(<ProductSheet product={product} onClose={() => {}} />);
    expect(await screen.findByText(/Followed as typed.*per can/)).toBeInTheDocument();
  });
});
