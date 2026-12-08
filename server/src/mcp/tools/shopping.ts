import * as s from '../../domain/schemas.js';
import type { ToolContext } from './context.js';

export function registerShoppingTools({ shopping, purchase, tool, ro, rw, del }: ToolContext) {
  // --- Shopping list -------------------------------------------------------
  tool('list_shopping_list', 'List the shopping list (unchecked items first).', {}, ro, () => shopping.list());
  tool(
    'add_shopping_item',
    'Add an item to the shopping list; merges with the same unchecked item if present. Pass nonFood: true (or a non-food category like household, hygiene, baby, pets, home) for non-food items so completing shopping does not add them to kitchen stock.',
    s.shoppingAdd.shape,
    rw,
    (a) => shopping.add(a),
  );
  tool(
    'add_missing_ingredients',
    'Add to the shopping list what a recipe is short of (scaled to servings), compared with the stock. What the list already holds for this recipe is taken off, so calling it again adds nothing; generating the list from the plan later does not ask for it twice. Returns the lines added or increased.',
    s.recipeAvailability.shape,
    rw,
    (a) => shopping.addMissing(a),
  );
  tool(
    'check_shopping_item',
    'Check (bought) or uncheck a shopping list item. Give what the receipt says: the real quantity and price, and where to put it away (fridge, freezer, pantry; omit for the product usual place).',
    s.shoppingCheck.shape,
    rw,
    (a) => shopping.setChecked(a.id, a.checked, a.price, a.quantity, a.location),
  );
  tool('remove_shopping_item', 'Remove an item from the shopping list.', s.idParam.shape, del, (a) => shopping.remove(a.id));
  tool(
    'generate_shopping_list',
    'Rebuild the auto-generated part of the shopping list from the meal plan between two dates. Meals from today on are served in date order from the current stock; each line covers what they go short of and lists those meals, earliest first; lines with restockOnly are only there to get back to a minimum. Returns items, notCoverable (missing from meals dated before shoppingDate, so shopping cannot help) and expiryWarnings. Quantities are rounded up to whole packs; a line with packEstimated=true used a typical pack size because the real one is unknown (set it with update_product buyPack). Manually added items are kept; what add_missing_ingredients added for a planned recipe is not asked for again.',
    s.shoppingGenerate.shape,
    rw,
    (a) => shopping.generate(a),
  );
  tool(
    'get_waste_risks',
    'Fresh food that expires before the next planned meal that uses it (read-only): use it up sooner, move the meal, or freeze it.',
    {},
    ro,
    () => shopping.wasteRisks(),
  );
  tool(
    'complete_shopping',
    'Shopping done: move checked food/tracked items into stock (each in its own place unless a location is given), clear non-food/untracked checked items without adding them to stock, and remove all checked items from the list. If prices were entered on the lines (or a total is given) the purchase is also recorded as an expense.',
    s.shoppingComplete.shape,
    rw,
    (a) => shopping.completePurchase(a.location, { store: a.store, total: a.total, date: a.date }),
  );
  tool(
    'parse_purchase_text',
    'Parse free-text shopping notes into structured lines matched against household products and the shopping list (read-only).',
    s.purchaseText.shape,
    ro,
    (a) => purchase.parse(a.text),
  );
  tool(
    'apply_purchase',
    'Put bought items into stock, remove matching lines from the shopping list and record the expense in one transaction.',
    s.purchaseApply.shape,
    rw,
    (a) => purchase.apply(a),
  );
}
