import { fold } from './names.js';
import type { NutrientValues } from './nutrition.js';

/** Words that carry no meaning in a food name. */
const FILLERS = new Set(['de', 'du', 'des', 'au', 'aux', 'la', 'le', 'les', 'en', 'of']);
/** Words allowed ahead of the food itself ("Bio carottes"). */
const LEADING = new Set(['bio', 'organic']);

const words = (text: string) =>
  fold(text)
    .split(' ')
    .filter((w) => w.length > 1 && !FILLERS.has(w));

/** Words that turn a food into another one (fried, dried, made into a drink or a sauce). */
const PREPARED = new Set(
  words(
    'frit frite grillé grillée séché séchée poudre fumé fumée mariné marinée confit confite purée chips soupe sauce jus sirop thé saveur arôme gratin ' +
      'fried grilled dried powder smoked marinated juice syrup tea soup flavour flavor',
  ),
);

/** False when the energy cannot come from the macros listed: such an entry was typed wrong. */
function coherent({ kcal = 0, protein = 0, carbs = 0, fat = 0 }: NutrientValues): boolean {
  return Math.abs(kcal - (4 * protein + 4 * carbs + 9 * fat)) <= Math.max(60, kcal * 0.35);
}

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

/**
 * The catalogue entry that stands for a product name, or null: no values are better than another food's. The entry
 * must hold every word of the name and start with its first one ("Petit beurre" is not butter), must not be a
 * prepared form the name does not ask for, and its figures must add up. Among those, short names without a brand and
 * energy close to the others win.
 */
export function closestHit<T extends { name: string; brands: string | null; per100: NutrientValues }>(name: string, hits: T[]): T | null {
  const asked = words(name);
  const first = asked.findIndex((w) => !LEADING.has(w));
  const want = first < 0 ? [] : asked.slice(first);
  if (want.length === 0) return null;
  const matching = hits.filter((hit) => {
    const have = words(hit.name);
    return (
      have.find((w) => !LEADING.has(w)) === want[0] &&
      want.every((w) => have.includes(w)) &&
      have.every((w) => want.includes(w) || !PREPARED.has(w)) &&
      coherent(hit.per100)
    );
  });
  const [head] = matching;
  if (!head) return null;
  const usual = median(matching.map((hit) => hit.per100.kcal ?? 0));
  const score = (hit: T) =>
    -hit.name.length * 0.2 - (hit.brands ? 5 : 0) - (Math.abs((hit.per100.kcal ?? 0) - usual) / Math.max(usual, 50)) * 30;
  return matching.reduce((best, hit) => (score(hit) > score(best) ? hit : best), head);
}
