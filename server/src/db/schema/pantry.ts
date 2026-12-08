import { index, integer, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { DATE_KINDS, household, LOCATIONS } from './common.js';

// Products and what is at home: stock lines and what was thrown away.

export const products = sqliteTable(
  'products',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    householdId: household(),
    name: text('name').notNull(),
    /** Lower-cased name used for case-insensitive lookups. */
    nameKey: text('name_key').notNull(),
    category: text('category'),
    // The DDL default is legacy and never used (the app always sets the unit, see DEFAULT_UNIT).
    // It is left as is: changing a SQLite default makes drizzle recreate the table, which would
    // cascade-delete every row that references it while foreign keys are on.
    defaultUnit: text('default_unit').notNull().default('pièce'),
    /** Alert threshold, expressed in defaultUnit. */
    minStock: real('min_stock'),
    /** Last known price in cents per 1 `priceUnit` (g, ml, piece, ...). Null until a price is recorded. */
    unitPrice: real('unit_price'),
    priceUnit: text('price_unit'),
    /** Always at home (oil, salt, pepper...): kept in recipes but never bought, counted or used up. */
    isStaple: integer('is_staple', { mode: 'boolean' }).notNull().default(false),
    /** Conversions that let g, ml and pieces be compared: 1 piece weighs this many grams... */
    gramsPerPiece: real('grams_per_piece'),
    /** ...and 1 ml weighs this many grams (density). */
    gramsPerMl: real('grams_per_ml'),
    /** Drained weight / net (label) weight, e.g. 125/200 for beans: recipes talk drained grams, stock holds net grams. */
    drainedRatio: real('drained_ratio'),
    /** Days an opened pack keeps (sauce 3, coconut milk 4): sets the expiry when a pack is opened. */
    openedShelfLifeDays: integer('opened_shelf_life_days'),
    /** JSON array of allergen keys that overrides the name-based guess (null = guess, [] = none). */
    allergens: text('allergens'),
    /** JSON ProductNutrition (values per 100 g and where they come from); null until set. */
    nutrition: text('nutrition'),
    /** Days it keeps in the freezer / once thawed. Null: the category default (domain/freezing.ts). */
    frozenShelfLifeDays: integer('frozen_shelf_life_days'),
    thawedShelfLifeDays: integer('thawed_shelf_life_days'),
    /** Brand and barcode (digits), for telling similar products apart and for the nutrition lookup. */
    brand: text('brand'),
    barcode: text('barcode'),
    /** How it is usually bought: one pack holds this much, in `buyPackUnit` (g, ml or piece). Null: no known format. */
    buyPackSize: real('buy_pack_size'),
    buyPackUnit: text('buy_pack_unit'),
    /** Where the format comes from. `manual` is never replaced; null (older rows) counts as learned from purchases. */
    buyPackSource: text('buy_pack_source', { enum: ['manual', 'learned', 'catalog'] }),
    /** Bought by the piece or by weight (carrots, lemons): the list is never rounded up to a pack, and no format is learned. */
    buyLoose: integer('buy_loose', { mode: 'boolean' }).notNull().default(false),
    /** Where it goes when bought (fridge, freezer, pantry), learned from where it was last put away. Null: guessed from the aisle. */
    defaultLocation: text('default_location', { enum: LOCATIONS }),
    /** Explicit food vs non-food override. Null: inferred from the aisle (household, hygiene, baby, pets, home = non-food). */
    isFood: integer('is_food', { mode: 'boolean' }),
    /** Whether purchasing this product adds a line to kitchen stock. Null: defaults to effective `isFood` (true for food, false for non-food). */
    trackStock: integer('track_stock', { mode: 'boolean' }),
  },
  (t) => [uniqueIndex('products_household_name_idx').on(t.householdId, t.nameKey)],
);

/** Other names a product goes by, e.g. the wording on a receipt. Lower-cased and unique per household. */
export const productAliases = sqliteTable(
  'product_aliases',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    householdId: household(),
    productId: integer('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    alias: text('alias').notNull(),
    aliasKey: text('alias_key').notNull(),
  },
  (t) => [
    uniqueIndex('product_aliases_household_key_idx').on(t.householdId, t.aliasKey),
    index('product_aliases_product_idx').on(t.productId),
  ],
);

export const stockItems = sqliteTable(
  'stock_items',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    householdId: household(),
    productId: integer('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    quantity: real('quantity').notNull(),
    unit: text('unit').notNull(),
    location: text('location', { enum: LOCATIONS }).notNull().default('pantry'),
    /** ISO date YYYY-MM-DD. */
    expiresOn: text('expires_on'),
    addedOn: text('added_on').notNull(),
    /** "There is some, amount unknown" (plenty of pasta): counts as available, never used up by cooking. */
    approximate: integer('approximate', { mode: 'boolean' }).notNull().default(false),
    /** Size of one pack, in `unit` (3 cartons of 200 ml: quantity 600, packSize 200). Null when not bought in packs. */
    packSize: real('pack_size'),
    /** True when `packSize` was inferred from `quantity` on `open()`, so `unopen()` restores `null`. */
    packSizeInferred: integer('pack_size_inferred', { mode: 'boolean' }).notNull().default(false),
    /** Set once a pack is opened (then `quantity` is what is left of that single pack). ISO date. */
    openedOn: text('opened_on'),
    /** The date printed on the pack (ISO). `expiresOn` is what the rules make of it (opened shelf life); this one is kept so it can be recomputed. */
    printedExpiresOn: text('printed_expires_on'),
    /** What the printed date means: a use-by date (unsafe after) or a best-before date (quality only). Null: unspecified, read as best-before. */
    dateKind: text('date_kind', { enum: DATE_KINDS }),
    /** Set when the line was frozen / thawed here (ISO date); they replace the printed date as the clock. */
    frozenOn: text('frozen_on'),
    thawedOn: text('thawed_on'),
    /** Free text about this line ("half of it was a gift", "for Sunday"); lines with different notes are not merged. */
    note: text('note'),
    /** What was paid, in cents per `unit` (a base unit), when known: a receipt or a priced shopping line. Lines paid differently are not merged. */
    paidUnitPrice: real('paid_unit_price'),
  },
  (t) => [index('stock_household_idx').on(t.householdId), index('stock_household_product_idx').on(t.householdId, t.productId)],
);

export const wasteLog = sqliteTable(
  'waste_log',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    householdId: household(),
    productId: integer('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    quantity: real('quantity').notNull(),
    unit: text('unit').notNull(),
    /** Estimated value in cents from the last known product price; null when unpriced. */
    costCents: integer('cost_cents'),
    reason: text('reason', { enum: ['expired', 'spoiled', 'leftover', 'other'] })
      .notNull()
      .default('expired'),
    date: text('date').notNull(),
  },
  (t) => [index('waste_log_household_date_idx').on(t.householdId, t.date)],
);

/**
 * One physical item (a barcode) that maps to a household product, which is a concept ("Pasta"): a product can have many,
 * one per format or brand bought. The pack size is what is saved here; it wins over the catalogue's when that is wrong.
 */
export const productBarcodes = sqliteTable(
  'product_barcodes',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    householdId: household(),
    productId: integer('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    /** Normalised to 13 digits (EAN-8 and GTIN-14 with an indicator keep their length), see domain/barcode.ts. */
    code: text('code').notNull(),
    brand: text('brand'),
    /** Size of one pack in a base unit (g or ml), when known. */
    packSize: real('pack_size'),
    unit: text('unit'),
    /** The catalogue's name for this item ("Spaghetti n°5 Barilla"), kept for display. */
    label: text('label'),
  },
  (t) => [
    uniqueIndex('product_barcodes_household_code_idx').on(t.householdId, t.code),
    index('product_barcodes_product_idx').on(t.productId),
  ],
);
