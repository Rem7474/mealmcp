import { and, eq, gte, lte, sql } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { type MEAL_TYPES, mealPlan, recipeIngredients, recipes } from '../db/schema.js';
import { toDrainedFrame, toNetFrame } from '../domain/convert.js';
import { laterOf, today } from '../domain/dates.js';
import { round } from '../domain/units.js';
import type { ProductService } from './products.js';
import type { RecipeService } from './recipes.js';
import type { StockService } from './stock.js';
import { createLedger, type ExpiredUse, type Ledger } from './stockLedger.js';

type MealType = (typeof MEAL_TYPES)[number];
const SLOT: Record<MealType, number> = { breakfast: 0, lunch: 1, snack: 2, dinner: 3 };
const FOREVER = '9999-12-31';

export interface ExpiryWarning extends ExpiredUse {
  productId: number;
  ingredient: string;
  /** Day of the meal that needs it. */
  date: string;
}

export interface Shortfall {
  productId: number;
  ingredient: string;
  missing: number;
  unit: string;
  /** Day of the meal that goes short. */
  date: string;
}

/** What one ingredient of one meal gets out of the stock left by the meals before it. Recipe frame (drained grams). */
export interface ProjectedIngredient {
  productId: number;
  name: string;
  unit: string;
  needed: number;
  covered: number;
  /** Not rounded, so that several meals add up exactly; round it before showing it. */
  missing: number;
  /** What is left once this meal is served, and how much of it is in opened packs. */
  remaining: { quantity: number; opened: number };
  staple?: true;
  approximate?: true;
}

export interface ProjectedMeal {
  mealId: number;
  recipeId: number;
  date: string;
  mealType: MealType;
  name: string;
  ingredients: ProjectedIngredient[];
  expiryWarnings: ExpiryWarning[];
}

type Ingredient = { productId: number; name: string; quantity: number; unit: string };

/**
 * Chronological stock projection: starting from what is in stock today, every uncooked planned meal takes its
 * ingredients in order, so a meal is only covered by what the earlier ones leave. A pure read.
 *
 * Planned meals dated before today are always left out, whatever range is asked for: nobody knows whether they
 * happened, and nothing can be bought for them any more.
 */
export function createProjectionService(
  db: Db,
  hid: number,
  productService: ProductService,
  stock: StockService,
  recipeService: RecipeService,
) {
  const productsById = () => new Map(productService.list().map((p) => [p.id, p]));
  type Products = ReturnType<typeof productsById>;

  /** Uncooked planned recipes between two dates, in the order they are eaten, each with its scaled ingredients. */
  const plannedMeals = (from: string, to: string) => {
    const rows = db
      .select({
        mealId: mealPlan.id,
        date: mealPlan.date,
        mealType: mealPlan.mealType,
        servings: mealPlan.servings,
        recipeId: recipes.id,
        recipeServings: recipes.servings,
        name: recipes.name,
      })
      .from(mealPlan)
      .innerJoin(recipes, eq(recipes.id, mealPlan.recipeId))
      .where(and(eq(mealPlan.householdId, hid), eq(mealPlan.cooked, false), gte(mealPlan.date, from), lte(mealPlan.date, to)))
      .all()
      .sort((a, b) => a.date.localeCompare(b.date) || SLOT[a.mealType] - SLOT[b.mealType] || a.mealId - b.mealId);
    if (rows.length === 0) return [];
    const wanted = db
      .select({
        recipeId: recipeIngredients.recipeId,
        productId: recipeIngredients.productId,
        quantity: recipeIngredients.quantity,
        unit: recipeIngredients.unit,
      })
      .from(recipeIngredients)
      .innerJoin(recipes, eq(recipes.id, recipeIngredients.recipeId))
      .where(and(eq(recipes.householdId, hid), sql`${recipeIngredients.toTaste} = 0`))
      .orderBy(recipeIngredients.id)
      .all();
    return rows.map(({ recipeId, recipeServings, servings, ...meal }) => ({
      ...meal,
      recipeId,
      ingredients: wanted
        .filter((i) => i.recipeId === recipeId)
        .map((i) => ({ productId: i.productId, unit: i.unit, quantity: (i.quantity * servings) / recipeServings })),
    }));
  };

  /** Takes one ingredient out of the ledger on `date`. Staples and "plenty of it" products are never short. */
  const serve = (ledger: Ledger, products: Products, ing: Omit<Ingredient, 'name'>, date: string) => {
    const product = products.get(ing.productId)!;
    const drained = (q: number) => toDrainedFrame(product, q, ing.unit);
    const before = ledger.left(product, ing.unit, date).total;
    const covers = product.isStaple ? ('staple' as const) : ledger.hasApproximate(product.id) ? ('approximate' as const) : null;
    const taken = covers ? { missing: 0, expired: [] } : ledger.take(product, toNetFrame(product, ing.quantity, ing.unit), ing.unit, date);
    const missing = drained(taken.missing);
    const after = ledger.left(product, ing.unit, date);
    return {
      line: {
        productId: product.id,
        name: product.name,
        unit: ing.unit,
        needed: round(ing.quantity),
        covered: round(ing.quantity - missing),
        missing,
        remaining: { quantity: round(drained(after.total)), opened: round(drained(after.opened)) },
        ...(covers === 'staple' ? { staple: true as const } : {}),
        ...(covers === 'approximate' ? { approximate: true as const } : {}),
      } satisfies ProjectedIngredient,
      inStock: round(drained(before)),
      expiryWarnings: taken.expired.map((e): ExpiryWarning => ({ ...e, productId: product.id, ingredient: product.name, date })),
    };
  };

  const walk = (meals: ReturnType<typeof plannedMeals>, ledger: Ledger, products: Products): ProjectedMeal[] =>
    meals.map(({ ingredients, ...meal }) => {
      const served = ingredients.map((ing) => serve(ledger, products, ing, meal.date));
      return {
        ...meal,
        ingredients: served.map((s) => s.line),
        expiryWarnings: served.flatMap((s) => s.expiryWarnings),
      };
    });

  const svc = {
    /**
     * The meals planned between two dates with what the stock can still give each of them. Meals between today and
     * `from` use their share first. `ledger` is the stock left after the last one.
     */
    project({ from, to }: { from: string; to: string }) {
      const products = productsById();
      const ledger = createLedger(stock.list());
      const meals = walk(plannedMeals(today(), to), ledger, products).filter((m) => m.date >= from);
      return { meals, ledger, products };
    },

    /** How much of each product the meals planned between two dates ask for (stock frame is left to the caller). */
    demand(from: string, to: string) {
      return plannedMeals(from, to).flatMap((m) => m.ingredients);
    },

    /**
     * Whether a recipe could be cooked on `date`, once the meals planned before have had their share. Meals of that
     * day only count when `mealType` says which slot the recipe is for: those of the earlier slots are served first.
     * With `untilOwnMeal`, the meals up to `date` are served until the first one of this very recipe, if it is planned.
     */
    availability({
      id,
      servings,
      date,
      mealType,
      untilOwnMeal,
    }: {
      id: number;
      servings?: number;
      date: string;
      mealType?: MealType;
      untilOwnMeal?: boolean;
    }) {
      const recipe = recipeService.get(id);
      let day = laterOf(date, today());
      const products = productsById();
      const ledger = createLedger(stock.list());
      const planned = plannedMeals(today(), day);
      let earlier = planned.filter((m) => m.date < day || (!!mealType && SLOT[m.mealType] < SLOT[mealType]));
      if (untilOwnMeal) {
        const own = planned.findIndex((m) => m.recipeId === id);
        earlier = own < 0 ? planned : planned.slice(0, own);
        // Not planned: it may be cooked any day, starting today.
        day = planned[own]?.date ?? today();
      }
      walk(earlier, ledger, products);
      const scale = (servings ?? recipe.servings) / recipe.servings;
      const expiryWarnings: ExpiryWarning[] = [];
      const ingredients = recipe.ingredients.map((ing) => {
        const base = { name: ing.name, unit: ing.unit, needed: round(ing.quantity * scale) };
        if (ing.toTaste) return { ...base, inStock: 0, missing: 0, toTaste: true as const };
        const served = serve(ledger, products, { ...ing, quantity: ing.quantity * scale }, day);
        expiryWarnings.push(...served.expiryWarnings);
        const { staple, approximate, missing } = served.line;
        if (staple) return { ...base, inStock: base.needed, missing: 0, staple };
        if (approximate) return { ...base, inStock: base.needed, missing: 0, approximate };
        return { ...base, inStock: served.inStock, missing: round(missing) };
      });
      return {
        recipeId: recipe.id,
        name: recipe.name,
        servings: servings ?? recipe.servings,
        date,
        // Food past its date by then is never a plain "yes".
        canCook: ingredients.every((i) => i.missing === 0) && expiryWarnings.length === 0,
        missingEquipment: recipe.equipment.filter((e) => !e.owned).map((e) => e.name),
        ingredients,
        expiryWarnings,
      };
    },

    /**
     * What planning the given meals leaves short or past its date. A meal answers for itself, and for the later meals
     * (not among the given ones) that now go short of something it uses.
     */
    impact(mealIds: number[]) {
      const added = new Set(mealIds);
      const out = new Map(mealIds.map((id) => [id, { stockShortfalls: [] as Shortfall[], expiryWarnings: [] as ExpiryWarning[] }]));
      const now = today();
      const lastUser = new Map<number, number>();
      for (const meal of svc.project({ from: now, to: FOREVER }).meals) {
        if (added.has(meal.mealId)) for (const i of meal.ingredients) lastUser.set(i.productId, meal.mealId);
        const owner = (productId: number) => out.get(added.has(meal.mealId) ? meal.mealId : (lastUser.get(productId) ?? -1));
        for (const i of meal.ingredients)
          if (i.missing > 0)
            owner(i.productId)?.stockShortfalls.push({
              productId: i.productId,
              ingredient: i.name,
              missing: round(i.missing),
              unit: i.unit,
              date: meal.date,
            });
        for (const warning of meal.expiryWarnings) owner(warning.productId)?.expiryWarnings.push(warning);
      }
      return out;
    },
  };
  return svc;
}

export type ProjectionService = ReturnType<typeof createProjectionService>;
