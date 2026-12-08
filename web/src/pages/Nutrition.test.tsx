import { screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { mockApi, renderApp } from '../test/utils';
import type { RecipeNutritionInfo } from '../types';
import { RecipeNutrition } from './Nutrition';

beforeEach(() => localStorage.setItem('mealmcp.lang', 'en'));

const info: RecipeNutritionInfo = {
  recipeId: 1,
  name: 'Fried egg',
  servings: 1,
  total: {},
  perServing: {},
  coverage: { ingredients: 1, covered: 0, missing: [], noWeight: ['Egg'], estimated: [], complete: false },
};

describe('recipe nutrition', () => {
  it('names an unknown weight instead of claiming there are no values', async () => {
    mockApi({
      'GET /settings': { status: 200, body: { nutrition: { enabled: true } } },
      'GET /recipes/1/nutrition': { status: 200, body: info },
    });
    renderApp(<RecipeNutrition id={1} />);
    expect(await screen.findByText('Lower bound: unknown weight for Egg.')).toBeTruthy();
    expect(screen.queryByText(/No nutrition values yet/)).toBeNull();
  });

  it('says which weights are estimates', async () => {
    mockApi({
      'GET /settings': { status: 200, body: { nutrition: { enabled: true } } },
      'GET /recipes/2/nutrition': {
        status: 200,
        body: {
          ...info,
          recipeId: 2,
          coverage: { ingredients: 1, covered: 1, missing: [], noWeight: [], estimated: ['Egg'], complete: true },
        },
      },
    });
    renderApp(<RecipeNutrition id={2} />);
    expect(await screen.findByText('Estimated weight per piece for Egg.')).toBeTruthy();
  });
});
