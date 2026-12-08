import { and, eq, gte, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { Db } from '../db/index.js';
import { type Location, mealPlan, products, recipes, shoppingItemMeals, shoppingItems } from '../db/schema.js';
import { roundToPacks } from '../domain/buyFormat.js';
import { guessCategory, isFoodProduct, tracksStock } from '../domain/categories.js';
import { convertQuantity, toDrainedFrame, toNetFrame } from '../domain/convert.js';
import { addDays, today } from '../domain/dates.js';
import { NotFoundError } from '../domain/errors.js';
import { costCents, toCents } from '../domain/pricing.js';
import type { recipeAvailability, shoppingAdd, shoppingComplete, shoppingGenerate } from '../domain/schemas.js';
import { typicalFormat } from '../domain/typicalFormats.js';
import { shownPrice } from '../domain/unitPrice.js';
import { normalizeUnit, round, toBase } from '../domain/units.js';
import type { BudgetService } from './budget.js';
import type { PlannerService } from './planner.js';
import type { ProductService } from './products.js';
import type { ExpiryWarning, ProjectionService, Shortfall } from './projection.js';
import type { RecipeService } from './recipes.js';
import type { SeasonService } from './seasons.js';
import { type StockService, stockKey } from './stock.js';

export function createShoppingService(
  db: Db,
  hid: number,
  productService: ProductService,
  stock: StockService,
  recipeService: RecipeService,
  planner: PlannerService,
  budget: BudgetService,
  seasons: SeasonService,
  projection: ProjectionService,
) {
  const mine = eq(shoppingItems.householdId, hid);
  const view = () =>
    db
      .select({
        id: shoppingItems.id,
        productId: shoppingItems.productId,
        name: products.name,
        category: products.category,
        isFood: products.isFood,
        trackStock: products.trackStock,
        quantity: shoppingItems.quantity,
        unit: shoppingItems.unit,
        checked: shoppingItems.checked,
        source: shoppingItems.source,
        priceCents: shoppingItems.priceCents,
        neededQuantity: shoppingItems.neededQuantity,
        estimatedPackSize: shoppingItems.estimatedPackSize,
        location: shoppingItems.location,
        defaultLocation: products.defaultLocation,
        buyPackSize: products.buyPackSize,
        buyPackUnit: products.buyPackUnit,
        buyLoose: products.buyLoose,
        unitPrice: products.unitPrice,
        priceUnit: products.priceUnit,
        gramsPerPiece: products.gramsPerPiece,
        gramsPerMl: products.gramsPerMl,
      })
      .from(shoppingItems)
      .innerJoin(products, eq(products.id, shoppingItems.productId));

  type Row = ReturnType<ReturnType<typeof view>['all']>[number];
  /** Adds `estimatedCents`: the entered price, else quantity x last known unit price, else null. */
  const decorate = ({
    unitPrice,
    priceUnit,
    gramsPerPiece,
    gramsPerMl,
    buyPackSize,
    buyPackUnit,
    buyLoose,
    defaultLocation,
    neededQuantity,
    estimatedPackSize,
    ...row
  }: Row) => {
    // Bought in packs: how big one is, how many, and what is left over once the meals are served.
    const packSize = estimatedPackSize ?? (!buyLoose && buyPackSize && buyPackUnit === row.unit ? buyPackSize : null);
    const surplus =
      neededQuantity != null && row.quantity != null && row.quantity > neededQuantity ? round(row.quantity - neededQuantity) : 0;
    const cost = row.quantity != null ? costCents({ unitPrice, priceUnit, gramsPerPiece, gramsPerMl }, row.quantity, row.unit) : null;
    const estimatedCents = row.priceCents ?? (cost !== null ? Math.round(cost) : null);
    // Fruit and vegetables out of season come with in-season alternatives of the same kind (food only).
    const isFood = isFoodProduct({ name: row.name, category: row.category, isFood: row.isFood });
    const trackStock = tracksStock({ name: row.name, category: row.category, isFood: row.isFood, trackStock: row.trackStock });
    const season = isFood ? seasons.statusOf(row.name) : null;
    return {
      ...row,
      category: row.category ?? guessCategory(row.name),
      isFood,
      trackStock,
      needed: neededQuantity,
      packSize,
      /** The pack size is a typical one, not one known for this household. */
      packEstimated: estimatedPackSize !== null,
      packs: packSize && row.quantity != null ? round(row.quantity / packSize) : null,
      surplus,
      /** Where it will be put away (null when the product is not tracked in kitchen stock). */
      storeIn: trackStock ? (row.location ?? productService.storageOf({ name: row.name, category: row.category, defaultLocation })) : null,
      estimatedCents,
      pricePer: shownPrice({ unitPrice, priceUnit, gramsPerPiece, gramsPerMl }),
      season: season ? (season.inSeason ? ('in' as const) : ('out' as const)) : null,
      seasonAlternatives: season && !season.inSeason ? seasons.alternativesTo(season.produce) : [],
    };
  };

  type Meal = { id: number; date: string; mealType: string; title: string; recipeId: number | null };
  /** Adds `meals`: the planned meals a generated line is for, earliest first. */
  const withMeals = <T extends { id: number; source: string }>(items: T[]) => {
    const links =
      items.length === 0
        ? []
        : db
            .select({
              itemId: shoppingItemMeals.shoppingItemId,
              id: mealPlan.id,
              date: mealPlan.date,
              mealType: mealPlan.mealType,
              title: sql<string>`coalesce(${recipes.name}, ${mealPlan.title}, '')`,
              recipeId: mealPlan.recipeId,
            })
            .from(shoppingItemMeals)
            .innerJoin(mealPlan, eq(mealPlan.id, shoppingItemMeals.mealId))
            .leftJoin(recipes, eq(recipes.id, mealPlan.recipeId))
            .where(
              inArray(
                shoppingItemMeals.shoppingItemId,
                items.map((i) => i.id),
              ),
            )
            .orderBy(mealPlan.date, mealPlan.id)
            .all();
    return items.map((i) => {
      const meals = links.filter((l) => l.itemId === i.id).map(({ itemId: _item, ...meal }): Meal => meal);
      // A generated line that no meal asks for is there to restock.
      return { ...i, meals, restockOnly: i.source === 'plan' && meals.length === 0 };
    });
  };

  type Product = ReturnType<ProductService['findOrCreate']>;
  /**
   * How much of what is on the list is there for this recipe, in `unit` and as written on labels: lines added by hand,
   * lines added for it, and the share of generated lines that its planned meals asked for. What other recipes and
   * meals asked for is not available to it. Null when a line without quantity says "buy some".
   */
  const listedFor = (recipeId: number, product: Product, unit: string) => {
    const lines = db
      .select()
      .from(shoppingItems)
      .where(and(mine, eq(shoppingItems.productId, product.id)))
      .all();
    let total = 0;
    for (const line of lines) {
      const inUnit = line.quantity === null ? null : convertQuantity(line.quantity, line.unit, unit, product);
      if (line.source === 'manual') {
        if (line.recipeId !== null && line.recipeId !== recipeId) continue;
        if (line.quantity === null) return null;
        total += inUnit ?? 0;
        continue;
      }
      // Shares are what the meals go short of, in the unit of their recipe.
      const shares = db
        .select({ quantity: shoppingItemMeals.quantity })
        .from(shoppingItemMeals)
        .innerJoin(mealPlan, eq(mealPlan.id, shoppingItemMeals.mealId))
        .where(and(eq(shoppingItemMeals.shoppingItemId, line.id), eq(mealPlan.recipeId, recipeId), eq(mealPlan.cooked, false)))
        .all();
      const share = toNetFrame(
        product,
        shares.reduce((sum, s) => sum + (s.quantity ?? 0), 0),
        unit,
      );
      // A line lowered by hand holds no more than what it says.
      total += inUnit === null ? share : Math.min(share, inUnit);
    }
    return total;
  };

  /** Day of the last meal the generated lines were built for; null without such a line. */
  const generatedThrough = () =>
    db
      .select({ date: sql<string | null>`max(${mealPlan.date})` })
      .from(shoppingItemMeals)
      .innerJoin(shoppingItems, eq(shoppingItems.id, shoppingItemMeals.shoppingItemId))
      .innerJoin(mealPlan, eq(mealPlan.id, shoppingItemMeals.mealId))
      .where(and(mine, eq(mealPlan.cooked, false), gte(mealPlan.date, today())))
      .get()?.date ?? null;

  /**
   * What a recipe needs and finds in stock. Once a list has been generated, the meals it was built for have first
   * claim on the stock: their shortfalls are on the list on that assumption.
   */
  const needsOf = (input: z.infer<typeof recipeAvailability>) => {
    const through = generatedThrough();
    return through
      ? projection.availability({ ...input, date: through, untilOwnMeal: true }).ingredients
      : recipeService.availability(input).ingredients;
  };

  /** What was added to the list for given recipes and is not in stock yet, keyed by recipe and product. */
  const addedForRecipes = () => {
    const out = new Map<string, { quantity: number; unit: string }[]>();
    const lines = db
      .select()
      .from(shoppingItems)
      .where(and(mine, eq(shoppingItems.source, 'manual'), isNotNull(shoppingItems.recipeId)))
      .all();
    for (const { recipeId, productId, quantity, unit } of lines) {
      if (quantity === null) continue;
      const key = `${recipeId}|${productId}`;
      out.set(key, [...(out.get(key) ?? []), { quantity, unit }]);
    }
    return out;
  };

  return {
    list() {
      return withMeals(view().where(mine).orderBy(shoppingItems.checked, products.name).all().map(decorate));
    },

    get(id: number) {
      const item = view()
        .where(and(mine, eq(shoppingItems.id, id)))
        .get();
      if (!item) throw new NotFoundError('Shopping item', id);
      return withMeals([decorate(item)])[0]!;
    },

    /** What the items still to buy should cost, from entered prices and last known product prices. */
    estimate() {
      const open = this.list().filter((i) => !i.checked);
      return {
        currency: budget.household().currency,
        totalCents: open.reduce((sum, i) => sum + (i.estimatedCents ?? 0), 0),
        pricedItems: open.filter((i) => i.estimatedCents !== null).length,
        /** Items with no price information: the total is a lower bound while this is above 0. */
        unpricedItems: open.filter((i) => i.estimatedCents === null).length,
      };
    },

    /** Adds several items in one go (all or nothing). */
    addMany(items: z.input<typeof shoppingAdd>[]) {
      return db.transaction(() => items.map((item) => this.add(item)));
    },

    /**
     * Puts what a recipe is short of on the list, on lines that remember the recipe. What the list already holds for it
     * is taken off, so asking twice adds nothing.
     * Countable items are rounded up to whole ones and drained weights become label weights.
     */
    addMissing(input: z.infer<typeof recipeAvailability>) {
      return db.transaction(() => {
        // The same product can appear on several lines of a recipe: the stock only covers their sum once.
        const needs = new Map<string, { name: string; unit: string; needed: number; inStock: number }>();
        for (const i of needsOf(input)) {
          if ('toTaste' in i || 'staple' in i || 'approximate' in i) continue;
          const key = `${i.unit}|${i.name}`;
          const need = needs.get(key);
          if (need) need.needed += i.needed;
          else needs.set(key, { name: i.name, unit: i.unit, needed: i.needed, inStock: i.inStock });
        }
        const added = [];
        for (const { name, unit, needed, inStock } of needs.values()) {
          if (needed <= inStock) continue;
          const product = productService.findOrCreate(name, unit);
          const short = toNetFrame(product, needed - inStock, unit);
          const wanted = unit === 'g' || unit === 'ml' ? short : Math.ceil(short - 1e-9);
          // A line without a quantity means "buy some": nothing to add to it.
          const listed = listedFor(input.id, product, unit);
          if (listed === null) continue;
          const quantity = round(wanted - listed);
          if (quantity > 0) added.push(this.add({ name, quantity, unit }, input.id));
        }
        return added;
      });
    },

    /** `recipeId` is for `addMissing` only, which has checked that the recipe is the household's. */
    add(input: z.input<typeof shoppingAdd>, recipeId: number | null = null) {
      const product = productService.findOrCreate(input.name, input.unit);
      // When explicitly marked non-food (or given a category when none was set yet), save it on the product.
      const patch: { isFood?: boolean; category?: string } = {};
      if (input.nonFood && product.isFood !== false) patch.isFood = false;
      if (input.category && !product.category) patch.category = input.category;
      else if (input.nonFood && !product.category && !guessCategory(product.name)) patch.category = 'household';
      if (Object.keys(patch).length > 0) productService.update({ id: product.id, ...patch });
      const rawUnit = input.unit ?? product.defaultUnit;
      const quantity = input.quantity != null ? toBase(input.quantity, rawUnit).quantity : null;
      const unit = normalizeUnit(rawUnit);
      // Same article already waiting on the list: add up instead of duplicating.
      const same = db
        .select()
        .from(shoppingItems)
        .where(
          and(
            mine,
            eq(shoppingItems.productId, product.id),
            eq(shoppingItems.unit, unit),
            eq(shoppingItems.checked, false),
            eq(shoppingItems.source, 'manual'),
            recipeId === null ? isNull(shoppingItems.recipeId) : eq(shoppingItems.recipeId, recipeId),
          ),
        )
        .get();
      if (same) {
        const total = same.quantity == null && quantity == null ? null : round((same.quantity ?? 0) + (quantity ?? 0));
        db.update(shoppingItems)
          .set({ quantity: total })
          .where(and(mine, eq(shoppingItems.id, same.id)))
          .run();
        return this.get(same.id);
      }
      const row = db.insert(shoppingItems).values({ householdId: hid, productId: product.id, quantity, unit, recipeId }).returning().get();
      return this.get(row.id);
    },

    /** Checks or unchecks an item; `price` (major units, null to clear) is what the line cost; `quantity` updates the amount. */
    setChecked(id: number, checked: boolean, price?: number | null, quantity?: number, location?: Location | null) {
      const current = this.get(id);
      db.update(shoppingItems)
        .set({
          checked,
          ...(price !== undefined ? { priceCents: price === null ? null : toCents(price) } : {}),
          ...(quantity !== undefined ? { quantity } : {}),
          // A corrected quantity is what was really bought, no longer a guess; the same one sent back changes nothing.
          ...(quantity !== undefined && quantity !== current.quantity ? { estimatedPackSize: null } : {}),
          ...(location !== undefined ? { location } : {}),
        })
        .where(and(mine, eq(shoppingItems.id, id)))
        .run();
      return this.get(id);
    },

    remove(id: number) {
      this.get(id);
      db.delete(shoppingItems)
        .where(and(mine, eq(shoppingItems.id, id)))
        .run();
    },

    /**
     * Rebuilds the generated part of the list from the stock projection: what each uncooked planned meal between two
     * dates cannot get once the meals before it are served, plus restocking of products under their minimum. Each
     * line is linked to the meals that go short, earliest first. With `shoppingDate` (the day of the trip, made
     * before cooking), shortfalls of earlier days cannot be bought in time and are returned apart. Staples, "to taste"
     * ingredients and products with a "plenty of it" marker are never added; countable items are rounded up to whole
     * pieces. Manually added items are left untouched; what was added for a recipe (see `addMissing`) is taken off
     * what that recipe's planned meals are short of, so it is not asked for twice.
     */
    generate({ from, to, includeLowStock, shoppingDate, minStockDays }: z.infer<typeof shoppingGenerate>) {
      const needs = new Map<
        string,
        { productId: number; unit: string; mealQuantity: number; lowStockQuantity: number; meals: Map<number, number> }
      >();
      const entryOf = (productId: number, unit: string) => {
        const k = stockKey(productId, unit);
        let entry = needs.get(k);
        if (!entry) {
          entry = { productId, unit, mealQuantity: 0, lowStockQuantity: 0, meals: new Map<number, number>() };
          needs.set(k, entry);
        }
        return entry;
      };

      const { meals, ledger, products: byId } = projection.project({ from, to });
      const notCoverable: (Shortfall & { mealId: number; meal: string })[] = [];
      const expiryWarnings: ExpiryWarning[] = meals.flatMap((m) => m.expiryWarnings);
      const added = addedForRecipes();
      /** Uses up the lines added for this recipe on what one of its meals needs; returns what is still short. */
      const afterAdded = (recipeId: number, productId: number, unit: string, missing: number) => {
        const product = byId.get(productId)!;
        let left = missing;
        for (const line of added.get(`${recipeId}|${productId}`) ?? []) {
          const net = convertQuantity(line.quantity, line.unit, unit, product);
          if (net === null || net <= 0 || left <= 0) continue;
          const available = toDrainedFrame(product, net, unit);
          const used = Math.min(available, left);
          left -= used;
          line.quantity *= 1 - used / available;
        }
        return left;
      };
      for (const meal of meals)
        for (const ing of meal.ingredients) {
          if (ing.missing <= 0) continue;
          if (shoppingDate && meal.date < shoppingDate) {
            notCoverable.push({
              productId: ing.productId,
              ingredient: ing.name,
              missing: round(ing.missing),
              unit: ing.unit,
              date: meal.date,
              mealId: meal.mealId,
              meal: meal.name,
            });
            continue;
          }
          const missing = afterAdded(meal.recipeId, ing.productId, ing.unit, ing.missing);
          if (missing <= 1e-6) continue;
          const entry = entryOf(ing.productId, ing.unit);
          entry.mealQuantity += missing;
          entry.meals.set(meal.mealId, (entry.meals.get(meal.mealId) ?? 0) + missing);
        }

      if (includeLowStock) {
        // With `minStockDays`, what the meals planned just after the period will use is a threshold too.
        const ahead = new Map<number, number>();
        if (minStockDays)
          for (const ing of projection.demand(addDays(to, 1), addDays(to, minStockDays))) {
            const product = byId.get(ing.productId)!;
            const quantity = convertQuantity(toNetFrame(product, ing.quantity, ing.unit), ing.unit, product.defaultUnit, product);
            if (quantity !== null) ahead.set(product.id, (ahead.get(product.id) ?? 0) + quantity);
          }
        for (const product of byId.values()) {
          const threshold = Math.max(product.minStock ?? 0, ahead.get(product.id) ?? 0);
          if (threshold <= 0 || product.isStaple || ledger.hasApproximate(product.id)) continue;
          const short = threshold - ledger.left(product, product.defaultUnit, today()).total;
          if (short > 1e-6)
            entryOf(product.id, product.defaultUnit).lowStockQuantity += toDrainedFrame(product, short, product.defaultUnit);
        }
      }

      db.transaction(() => {
        // Keep prices already entered on generated lines across regenerations.
        const prices = new Map(
          this.list()
            .filter((i) => i.source === 'plan' && !i.checked && i.priceCents !== null)
            .map((i) => [stockKey(i.productId, i.unit), i.priceCents as number]),
        );
        db.delete(shoppingItems)
          .where(and(mine, eq(shoppingItems.source, 'plan'), eq(shoppingItems.checked, false)))
          .run();
        for (const [k, n] of needs) {
          const product = byId.get(n.productId)!;
          const short = round(n.mealQuantity + n.lowStockQuantity);
          // Nobody buys 0.25 of a lemon: round countable items up to whole pieces.
          const missing = n.unit === 'piece' ? Math.ceil(short - 1e-9) : short;
          if (missing > 0) {
            // Bought by the label: 125 g of drained beans are 200 g net.
            let quantity = round(toNetFrame(product, missing, n.unit));
            let unit = n.unit;
            let needed: number | null = null;
            // A product bought in packs (eggs by 6, skyr 450 g) is rounded up to whole packs; the rest is surplus.
            // Without a format of its own, a common product gets the typical one, marked as an estimate.
            const own = product.buyPackSize && product.buyPackUnit ? { size: product.buyPackSize, unit: product.buyPackUnit } : null;
            const guessable = !own && (product.category ?? guessCategory(product.name)) !== 'produce' && isFoodProduct(product);
            const format = product.buyLoose
              ? null
              : (own ?? (guessable ? typicalFormat([product.name, ...product.aliases], n.unit) : null));
            let estimatedPackSize: number | null = null;
            if (format) {
              const inPackUnit = convertQuantity(quantity, n.unit, format.unit, product);
              if (inPackUnit !== null) {
                const rounded = roundToPacks(inPackUnit, format.size).quantity;
                if (rounded > inPackUnit + 1e-9) needed = round(inPackUnit);
                quantity = rounded;
                unit = format.unit;
                if (!own) estimatedPackSize = format.size;
              }
            }
            const line = db
              .insert(shoppingItems)
              .values({
                householdId: hid,
                productId: n.productId,
                quantity,
                unit,
                source: 'plan',
                neededQuantity: needed,
                estimatedPackSize,
                priceCents: prices.get(stockKey(n.productId, unit)) ?? prices.get(k) ?? null,
              })
              .returning()
              .get();
            for (const [mealId, quantity] of n.meals)
              db.insert(shoppingItemMeals)
                .values({ shoppingItemId: line.id, mealId, quantity: round(quantity) })
                .run();
          }
        }
      });
      return { items: this.list(), notCoverable, expiryWarnings };
    },

    /** The list alone, after rebuilding it (see `generate`). */
    generateFromPlan(input: z.infer<typeof shoppingGenerate>) {
      return this.generate(input).items;
    },

    /**
     * Fresh food that will go off before a planned meal gets to it (eggs expiring on Monday, a recipe on Thursday).
     * A pure read, over the meals planned in the next `horizonDays` days that are not cooked yet.
     */
    wasteRisks(horizonDays = 14) {
      const from = today();
      const firstUse = new Map<number, { date: string; title: string }>();
      for (const meal of planner.list({ from, to: addDays(from, horizonDays) })) {
        if (!meal.recipeId || meal.cooked) continue;
        const recipe = recipeService.get(meal.recipeId);
        for (const ing of recipe.ingredients)
          if (!ing.toTaste && !firstUse.has(ing.productId)) firstUse.set(ing.productId, { date: meal.date, title: recipe.name });
      }
      return stock
        .list()
        .flatMap((line) => {
          const use = firstUse.get(line.productId);
          if (!use || line.approximate || !line.expiresOn || line.expiresOn < from || line.expiresOn >= use.date) return [];
          return [
            {
              stockId: line.id,
              productId: line.productId,
              name: line.name,
              quantity: line.quantity,
              unit: line.unit,
              expiresOn: line.expiresOn,
              nextUseOn: use.date,
              nextUseMeal: use.title,
            },
          ];
        })
        .sort((a, b) => a.expiresOn.localeCompare(b.expiresOn));
    },

    /**
     * Something bought outside the list's own flow (typed in after shopping): takes it off the list. The same unit
     * lowers the quantity waiting, anything else (a list in g, a purchase in pieces) counts the article as bought.
     * Returns how many list lines were touched.
     */
    consume(productId: number, quantity: number, unit: string) {
      let left = quantity;
      let touched = 0;
      const lines = db
        .select()
        .from(shoppingItems)
        .where(and(mine, eq(shoppingItems.productId, productId)))
        .orderBy(shoppingItems.id)
        .all();
      for (const line of lines) {
        if (left <= 0) break;
        if (line.quantity !== null && line.unit === unit) {
          if (line.quantity > left) {
            db.update(shoppingItems)
              .set({ quantity: round(line.quantity - left) })
              .where(and(mine, eq(shoppingItems.id, line.id)))
              .run();
            left = 0;
            touched++;
            continue;
          }
          left = round(left - line.quantity);
        }
        db.delete(shoppingItems)
          .where(and(mine, eq(shoppingItems.id, line.id)))
          .run();
        touched++;
      }
      return touched;
    },

    /**
     * Moves every checked item into stock and clears it from the list. When prices were entered
     * (or a total is given) the purchase is also recorded as an expense, which teaches product prices.
     */
    completePurchase(location: Location | undefined, opts: Omit<z.infer<typeof shoppingComplete>, 'location'> = {}) {
      // One transaction for the whole thing: a failed expense must not leave a half-emptied list.
      return db.transaction(() => {
        const bought = this.list().filter((i) => i.checked);
        let movedToStock = 0;
        let completedNonStock = 0;
        for (const item of bought) {
          // An estimate bought as it stood says nothing about the real pack: learning it would turn a guess into a habit.
          if (item.quantity != null && !item.packEstimated) productService.learnFormat(item.productId, item.quantity, item.unit);
          if (item.trackStock) {
            // Put away where asked for the whole trip, else where this line was sent, else the product's usual place.
            const where = location ?? item.storeIn ?? 'pantry';
            if (location ?? item.location) productService.learnLocation(item.productId, where);
            stock.add({
              name: item.name,
              quantity: item.quantity ?? 1,
              unit: item.unit,
              location: where,
              price: item.priceCents === null ? undefined : item.priceCents / 100,
            });
            movedToStock++;
          } else {
            completedNonStock++;
          }
          db.delete(shoppingItems)
            .where(and(mine, eq(shoppingItems.id, item.id)))
            .run();
        }
        const priced = bought.filter((i) => i.priceCents !== null);
        const expense =
          priced.length > 0 || (opts.total != null && bought.length > 0)
            ? budget.recordExpense({
                date: opts.date,
                store: opts.store,
                total: opts.total ?? undefined,
                items: priced.map((i) => ({
                  name: i.name,
                  quantity: i.quantity ?? undefined,
                  unit: i.unit,
                  price: (i.priceCents as number) / 100,
                })),
                addToStock: false,
                location: location ?? 'pantry',
              })
            : null;
        return { movedToStock, completedNonStock, location: location ?? null, expenseId: expense?.id ?? null };
      });
    },
  };
}

export type ShoppingService = ReturnType<typeof createShoppingService>;
