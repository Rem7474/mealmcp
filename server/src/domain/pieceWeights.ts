import { fold } from './names.js';

/**
 * What one piece of a common food roughly weighs, in grams (a slice for bread, ham and cheese). Used only while the
 * product has no weight of its own: it is reported as an estimate and never written on the product. Names are matched
 * whole (case, accents and plurals aside), so "oignon frit" is not an onion and "citron vert" is not a lemon.
 */
const WEIGHTS: [grams: number, names: string[]][] = [
  [55, ['oeuf', 'egg']],
  [110, ['oignon', 'oignon jaune', 'oignon rouge', 'onion', 'red onion']],
  [25, ['echalote', 'shallot']],
  [5, ["gousse d'ail", 'garlic clove', 'clove of garlic']],
  [75, ['carotte', 'carrot']],
  [150, ['pomme de terre', 'potato', 'potatoes']],
  [300, ['patate douce', 'sweet potato', 'sweet potatoes']],
  [120, ['tomate', 'tomato', 'tomatoes']],
  [250, ['courgette', 'zucchini']],
  [300, ['aubergine', 'eggplant']],
  [150, ['poivron', 'poivron rouge', 'poivron vert', 'poivron jaune', 'bell pepper']],
  [300, ['concombre', 'cucumber']],
  [100, ['citron', 'citron jaune', 'lemon']],
  [150, ['pomme', 'apple']],
  [120, ['banane', 'banana']],
  [150, ['orange']],
  [150, ['avocat', 'avocado']],
  [30, ['pain de mie', 'sandwich bread']],
  [40, ['jambon', 'jambon blanc', 'ham']],
  [20, ['fromage a croque-monsieur', 'cheese slice']],
];

const BY_NAME = new Map(WEIGHTS.flatMap(([grams, names]) => names.map((name) => [fold(name), grams] as const)));

/** The typical weight of one piece of a product known by any of `names` (its name first, then its aliases). */
export function typicalPieceWeight(names: string[]): number | null {
  for (const name of names) {
    const grams = BY_NAME.get(fold(name));
    if (grams) return grams;
  }
  return null;
}
