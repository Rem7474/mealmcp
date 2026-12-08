import * as s from '../../domain/schemas.js';
import type { ToolContext } from './context.js';

export function registerRecipesTools({ recipes, projection, tool, ro, rw, del }: ToolContext) {
  // --- Recipes -------------------------------------------------------------
  tool('list_recipes', 'List recipes (summary). Optionally search by recipe or ingredient name.', s.recipeList.shape, ro, (a) =>
    recipes.list(a),
  );
  tool('get_recipe', 'Get a recipe with its ingredients and steps.', s.idParam.shape, ro, (a) => {
    const recipe = recipes.get(a.id);
    // An empty list is easy to overlook: say it, so the assistant offers to add steps instead of improvising them.
    return recipe.steps.length ? recipe : { ...recipe, notice: 'This recipe has no steps yet. Add them with update_recipe (steps).' };
  });
  tool('create_recipe', 'Create a recipe with its ingredient list.', s.recipeCreate.shape, rw, (a) => recipes.create(a));
  tool('update_recipe', 'Update a recipe. Passing ingredients replaces the whole ingredient list.', s.recipeUpdate.shape, rw, (a) =>
    recipes.update(a),
  );
  tool('delete_recipe', 'Delete a recipe and its planned occurrences.', s.idParam.shape, del, (a) => recipes.remove(a.id));
  tool(
    'check_recipe_availability',
    'Compare what a recipe needs with the stock: per ingredient needed / in stock / missing. Give date (and mealType) to check against the stock left by the meals planned before then, which also reports food past its date by that day (expiryWarnings). Without date, the stock as it is now.',
    s.datedAvailability.shape,
    ro,
    ({ date, mealType, ...a }) => (date ? projection.availability({ ...a, date, mealType }) : recipes.availability(a)),
  );
}
