import { and, eq, gte, lte, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { Db } from '../db/index.js';
import { MEAL_TYPES, mealPlan, recipes } from '../db/schema.js';
import { addDays, daysBetween, today } from '../domain/dates.js';
import { NotFoundError, ValidationError } from '../domain/errors.js';
import type { mealHistory, planAdd, planList } from '../domain/schemas.js';
import { round } from '../domain/units.js';
import type { ProjectionService } from './projection.js';
import type { RecipeService } from './recipes.js';
import type { SettingsService } from './settings.js';
import type { StockService } from './stock.js';

const weekdayOf = (isoDate: string) => {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(y, m - 1, d).getDay(); // 0 = Sunday
};

export function createPlannerService(
  db: Db,
  hid: number,
  recipeService: RecipeService,
  stock: StockService,
  settings: SettingsService,
  projection: ProjectionService,
) {
  const mine = eq(mealPlan.householdId, hid);
  const view = () =>
    db
      .select({
        id: mealPlan.id,
        date: mealPlan.date,
        mealType: mealPlan.mealType,
        recipeId: mealPlan.recipeId,
        recipeName: recipes.name,
        title: mealPlan.title,
        servings: mealPlan.servings,
        cooked: mealPlan.cooked,
      })
      .from(mealPlan)
      .leftJoin(recipes, eq(recipes.id, mealPlan.recipeId));

  /** Writes one meal. The stock warnings are worked out once everything asked for is in the plan. */
  const insert = (input: z.input<typeof planAdd>) => {
    const title = input.title?.trim() || null;
    if (!input.recipeId && !title) throw new ValidationError('Provide either recipeId or title');
    const recipe = input.recipeId ? recipeService.get(input.recipeId) : null;
    const row = db
      .insert(mealPlan)
      .values({
        householdId: hid,
        date: input.date,
        mealType: input.mealType,
        recipeId: recipe?.id ?? null,
        title,
        // Explicit servings win, then the household's usual number of eaters, then the recipe's own.
        servings: input.servings ?? settings.get().defaultServings ?? recipe?.servings ?? 4,
      })
      .returning()
      .get();
    return { id: row.id, dietConflicts: recipe?.dietConflicts ?? [] };
  };

  /** Not blocking: the household may know better, but the assistant should say so. */
  const planned = (added: ReturnType<typeof insert>[]) => {
    const impact = projection.impact(added.map((a) => a.id));
    return added.map(({ id, dietConflicts }) => ({ ...svc.get(id), dietConflicts, ...impact.get(id)! }));
  };

  const svc = {
    list({ from, to }: z.infer<typeof planList>) {
      return view()
        .where(and(mine, gte(mealPlan.date, from), lte(mealPlan.date, to)))
        .orderBy(
          mealPlan.date,
          sql`case ${mealPlan.mealType} when 'breakfast' then 0 when 'lunch' then 1 when 'snack' then 2 else 3 end`,
          mealPlan.id,
        )
        .all();
    },

    get(id: number) {
      const entry = view()
        .where(and(mine, eq(mealPlan.id, id)))
        .get();
      if (!entry) throw new NotFoundError('Planned meal', id);
      return entry;
    },

    add(input: z.input<typeof planAdd>) {
      return planned([insert(input)])[0]!;
    },

    /** Plans several meals in one go (all or nothing). */
    addMany(meals: z.input<typeof planAdd>[]) {
      return planned(db.transaction(() => meals.map(insert)));
    },

    remove(id: number) {
      svc.get(id);
      db.delete(mealPlan)
        .where(and(mine, eq(mealPlan.id, id)))
        .run();
    },

    /**
     * The meals the household expects to plan (see settings.plannedMeals) that have nothing planned yet
     * between two dates: the empty slots an assistant should fill.
     */
    slots({ from, to }: z.infer<typeof planList>) {
      const pattern = settings.get().plannedMeals ?? {};
      const planned = new Set(svc.list({ from, to }).map((m) => `${m.date}|${m.mealType}`));
      const open: { date: string; weekday: number; mealType: (typeof MEAL_TYPES)[number] }[] = [];
      for (let date = from, guard = 0; date <= to && guard < 400; date = addDays(date, 1), guard++) {
        const weekday = weekdayOf(date);
        for (const mealType of MEAL_TYPES)
          if (pattern[mealType]?.includes(weekday) && !planned.has(`${date}|${mealType}`)) open.push({ date, weekday, mealType });
      }
      return open;
    },

    /**
     * What was on the table recently (planned meals up to today, with whether they were cooked), and per recipe
     * how often and when it was last made, so a new menu does not repeat itself.
     */
    history({ days, recipeId }: z.infer<typeof mealHistory>) {
      const end = today();
      const meals = view()
        .where(
          and(
            mine,
            gte(mealPlan.date, addDays(end, -days)),
            lte(mealPlan.date, end),
            recipeId ? eq(mealPlan.recipeId, recipeId) : undefined,
          ),
        )
        .orderBy(sql`${mealPlan.date} desc`, mealPlan.id)
        .all();
      const byRecipe = new Map<number, { recipeId: number; name: string; times: number; lastMadeOn: string }>();
      for (const m of meals) {
        if (!m.recipeId) continue;
        const r = byRecipe.get(m.recipeId) ?? { recipeId: m.recipeId, name: m.recipeName ?? '', times: 0, lastMadeOn: m.date };
        r.times += 1;
        if (m.date > r.lastMadeOn) r.lastMadeOn = m.date;
        byRecipe.set(m.recipeId, r);
      }
      return {
        from: addDays(end, -days),
        to: end,
        meals,
        recipes: [...byRecipe.values()].sort((a, b) => b.times - a.times || b.lastMadeOn.localeCompare(a.lastMadeOn)),
      };
    },

    /**
     * How a recipe has actually gone at home: only meals marked as cooked count (a planned meal may never
     * have happened). A pure read, for the recipe page.
     */
    recipeStats(recipeId: number) {
      recipeService.get(recipeId);
      const end = today();
      const cooked = view()
        .where(and(mine, eq(mealPlan.recipeId, recipeId), eq(mealPlan.cooked, true), lte(mealPlan.date, end)))
        .orderBy(sql`${mealPlan.date} desc`, sql`${mealPlan.id} desc`)
        .all();
      const upcoming = view()
        .where(and(mine, eq(mealPlan.recipeId, recipeId), eq(mealPlan.cooked, false), gte(mealPlan.date, end)))
        .orderBy(mealPlan.date, mealPlan.id)
        .get();
      const timesCooked = cooked.length;
      const firstCookedOn = timesCooked ? cooked[timesCooked - 1]!.date : null;
      // Meals per month over the span since the first time (at least one month, so one cook is not "30 a month").
      const spanDays = firstCookedOn ? Math.max(30, daysBetween(firstCookedOn, end) + 1) : 0;
      return {
        timesCooked,
        lastCookedOn: cooked[0]?.date ?? null,
        firstCookedOn,
        daysSinceLast: cooked[0] ? daysBetween(cooked[0].date, end) : null,
        perMonth: timesCooked ? round((timesCooked * 30) / spanDays) : 0,
        averageServings: timesCooked ? round(cooked.reduce((sum, m) => sum + m.servings, 0) / timesCooked) : null,
        nextPlannedOn: upcoming?.date ?? null,
        recent: cooked.slice(0, 5).map((m) => ({ id: m.id, date: m.date, mealType: m.mealType, servings: m.servings })),
      };
    },

    update({ id, ...patch }: { id: number; date?: string; mealType?: 'breakfast' | 'lunch' | 'dinner' | 'snack'; servings?: number }) {
      const entry = svc.get(id);
      if (entry.cooked) throw new ValidationError('A cooked meal cannot be edited');
      if (Object.keys(patch).length > 0) {
        db.update(mealPlan)
          .set(patch)
          .where(and(mine, eq(mealPlan.id, id)))
          .run();
      }
      return svc.get(id);
    },

    /** Marks a meal as cooked and takes its recipe's ingredients out of stock. */
    cook(id: number) {
      const entry = svc.get(id);
      if (entry.cooked) throw new ValidationError('This meal is already marked as cooked');
      const usage = db.transaction(() => {
        db.update(mealPlan)
          .set({ cooked: true })
          .where(and(mine, eq(mealPlan.id, id)))
          .run();
        if (!entry.recipeId) return [];
        const recipe = recipeService.get(entry.recipeId);
        const scale = entry.servings / recipe.servings;
        return recipe.ingredients
          .filter((ing) => !ing.toTaste)
          .map((ing) => stock.consume({ name: ing.name, quantity: round(ing.quantity * scale), unit: ing.unit }, { recipeFrame: true }));
      });
      return { meal: svc.get(id), usage };
    },
  };
  return svc;
}

export type PlannerService = ReturnType<typeof createPlannerService>;
