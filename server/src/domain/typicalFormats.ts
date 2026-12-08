import type { FORMAT_UNITS } from './buyFormat.js';

type FormatUnit = (typeof FORMAT_UNITS)[number];

/**
 * The pack a common product is usually sold in, used only while the household's own format is unknown. A guess:
 * it is shown as one and never written on the product. Names are spelled out (singular and plural, French and
 * English) and matched whole, so "beurre de cacahuète" is not butter and "pâte" is not pasta.
 */
const TYPICAL: { names: string[]; sizes: Partial<Record<FormatUnit, number>> }[] = [
  { names: ['beurre', 'beurre doux', 'beurre demi-sel', 'butter', 'salted butter', 'unsalted butter'], sizes: { g: 250 } },
  { names: ['creme', 'creme fraiche', 'creme liquide', 'cream', 'single cream', 'double cream'], sizes: { g: 200, ml: 200 } },
  { names: ['lait', 'lait entier', 'lait demi-ecreme', 'milk', 'whole milk', 'semi-skimmed milk'], sizes: { ml: 1000 } },
  { names: ['oeuf', 'oeufs', 'egg', 'eggs'], sizes: { piece: 6 } },
  { names: ['yaourt', 'yaourts', 'yaourt nature', 'yogurt', 'yoghurt'], sizes: { piece: 4 } },
  { names: ['mozzarella'], sizes: { g: 125 } },
  { names: ['feta'], sizes: { g: 200 } },
  { names: ['parmesan'], sizes: { g: 100 } },
  { names: ['emmental rape', 'gruyere rape', 'fromage rape', 'grated cheese'], sizes: { g: 200 } },
  { names: ['lardons'], sizes: { g: 200 } },
  { names: ['farine', 'farine de ble', 'flour', 'plain flour'], sizes: { g: 1000 } },
  { names: ['sucre', 'sucre en poudre', 'sugar'], sizes: { g: 1000 } },
  { names: ['riz', 'rice'], sizes: { g: 500 } },
  { names: ['pates', 'spaghetti', 'spaghettis', 'pasta'], sizes: { g: 500 } },
];

const normalize = (name: string) =>
  name.toLowerCase().replace(/œ/g, 'oe').normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ').trim();

const BY_NAME = new Map(TYPICAL.flatMap((entry) => entry.names.map((name) => [name, entry.sizes] as const)));

/**
 * The typical pack for a product known by any of `names` (its name first, then its aliases), in the unit the need
 * is expressed in when it is sold that way, else in the unit it is sold in.
 */
export function typicalFormat(names: string[], unit: string): { size: number; unit: FormatUnit } | null {
  for (const name of names) {
    const sizes = BY_NAME.get(normalize(name));
    if (!sizes) continue;
    const entries = Object.entries(sizes) as [FormatUnit, number][];
    const [found, size] = entries.find(([u]) => u === unit) ?? entries[0]!;
    return { size, unit: found };
  }
  return null;
}
