import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { LanguageSwitch } from '../i18n';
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

  it('marks a minimum and writes decimals as the language does', async () => {
    mockApi({
      'GET /settings': { status: 200, body: { nutrition: { enabled: true } } },
      'GET /recipes/3/nutrition': {
        status: 200,
        body: {
          ...info,
          recipeId: 3,
          perServing: { kcal: 531, protein: 33, carbs: 55.8, fat: 16.7, fiber: 10.7 },
          coverage: { ingredients: 2, covered: 1, missing: [], noWeight: ['Guacamole'], estimated: [], complete: false },
        },
      },
    });
    renderApp(
      <>
        <LanguageSwitch />
        <RecipeNutrition id={3} />
      </>,
    );
    await userEvent.click(screen.getByTitle('Français'));
    expect(await screen.findByText('≥ 531 kcal')).toBeTruthy();
    expect(screen.getByText('Glucides 55,8 g')).toBeTruthy();
    const note = screen.getByText('Minimum : poids inconnu pour Guacamole.');
    expect(note.closest('details')?.querySelector('summary')?.textContent).toContain('Comment sont calculées ces valeurs ?');
    await userEvent.click(screen.getByTitle('English'));
  });
});
