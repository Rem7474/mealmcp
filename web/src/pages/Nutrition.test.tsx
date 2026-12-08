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
  coverage: { ingredients: 1, covered: 0, missing: [], noWeight: ['Egg'], complete: false },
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
});
