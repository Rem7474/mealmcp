# Plan: Non-food items on the shopping list

## Context

MealMCP already has a `household` aisle in `server/src/domain/categories.ts`, but non-food items are still treated as kitchen ingredients everywhere:

1. Completing a shopping trip (`shopping.completePurchase`) or applying a purchase (`purchase.apply`) unconditionally adds every item to `stock_items` (`pantry` / `fridge` / `freezer`), polluting the kitchen stock with detergent, toothpaste, batteries or pet litter.
2. Non-food products appear in recipe ingredient autocompletion (`ProductDatalist`).
3. A single `household` aisle mixes cleaning, personal care/hygiene, baby, pets and home/hardware.
4. Budget summaries cannot distinguish food spending from non-food spending on supermarket trips.

## Goals

- Support non-food items as first-class citizens on the shopping list, in receipts/purchases, and in the budget, without breaking existing food workflows.
- Keep the data model additive and nullable: existing products automatically infer `isFood` and `trackStock` from their aisle/name, with explicit overrides when needed.
- Expose the full capability across REST, MCP, and the web UI (FR + EN).

## Design

### 1. Database schema (`server/src/db/schema/pantry.ts`)

Add two nullable boolean columns on `products` (plus generated Drizzle migration):

- `isFood` (`is_food`): `null` = inferred (`false` if effective category is a non-food aisle, `true` otherwise); `true`/`false` = explicit override.
- `trackStock` (`track_stock`): `null` = defaults to effective `isFood` (`true` for food, `false` for non-food); `true`/`false` = explicit override so a household can still track stock (and `minStock`) for detergent or diapers if desired.

### 2. Domain (`server/src/domain/categories.ts`)

- Expand `CATEGORIES` with dedicated non-food aisles while keeping `household` for backwards compatibility:
  - Food: `produce`, `dairy`, `meat_fish`, `bakery`, `pantry`, `frozen`, `drinks`
  - Non-food: `household` (cleaning & household), `hygiene` (hygiene & personal care), `baby`, `pets`, `home` (home & hardware)
  - Neutral: `other`
- Export `NON_FOOD_CATEGORIES`, `isNonFoodCategory()`, `isFoodProduct()`, and `tracksStock()`.
- Extend `KEYWORDS` (FR + EN) for `hygiene`, `baby`, `pets`, `home` and keep `household` for cleaning/laundry/paper goods.

### 3. Server services, API, and MCP

- **Products (`services/products.ts`, `domain/schemas/products.ts`)**:
  - `shapeProduct()` computes and returns effective `isFood` and `trackStock` booleans alongside existing fields.
  - `update()` accepts `isFood` and `trackStock` (`boolean | null | undefined`).
- **Shopping (`services/shopping.ts`, `domain/schemas/shopping.ts`)**:
  - `shoppingAdd` accepts optional `nonFood?: boolean` and `category?: string`. When `nonFood: true`, marks the product `isFood: false` (and sets a default non-food aisle if none exists).
  - `decorate()` exposes `isFood` and `trackStock`, skips seasonality for non-food items, and sets `storeIn: null` when `!trackStock`.
  - `completePurchase()` only calls `stock.add()` for items with `trackStock === true`. Non-tracked items are still removed from the shopping list, teach prices, and are included in the recorded expense. Returns `{ movedToStock, completedNonStock, location, expenseId }`.
- **Purchases (`services/purchase.ts`)**:
  - `match()` includes `isFood` and `trackStock` on each proposed line.
  - `apply()` skips `stock.add()` for non-tracked products while still consuming matching shopping list items and recording the expense + unit prices.
- **Budget (`services/budget.ts`)**:
  - `summary()` computes `foodCents` and `nonFoodCents` from itemised expense lines so the Budget page can show the Food vs Non-food split.
- **MCP (`server/src/mcp/`)**:
  - Update tool descriptions and server instructions for `add_shopping_item`, `update_product`, and `complete_shopping`.

### 4. Web UI & i18n

- **`web/src/pages/shared.tsx`**: update `AISLES`, export `NON_FOOD_AISLES`, add `foodOnly` prop to `ProductDatalist` (enabled on `Recipes.tsx` so non-food items do not clutter recipe ingredients).
- **`web/src/pages/Shopping.tsx`**:
  - Filter buttons (`All` / `Food` / `Non-food`) when non-food items exist or to focus the view.
  - Quick non-food toggle on the add form (sends `nonFood: true`).
  - Hide kitchen storage location selector (`fridge`/`freezer`/`pantry`) on checked non-tracked items, and show a subtle non-food badge.
- **`web/src/pages/ProductSheet.tsx`**:
  - Add `Non-food item` and `Track in stock` checkboxes; hide food-only shelf-life/drained-weight inputs when non-food.
- **`web/src/pages/Budget.tsx`**:
  - Show Food vs Non-food breakdown in `SummaryCard` when `nonFoodCents > 0`.
- **`web/src/i18n/en.ts` & `web/src/i18n/fr.ts`**: matching keys and placeholders for all new aisles and labels.

### 5. Verification

- Unit tests for category/food/stock-tracking helpers.
- Service tests for shopping completion, purchase apply, product updates, budget split, and two-household isolation.
- Web component tests and i18n parity test.
- Run `npm run lint && npm run typecheck && npm test`.
