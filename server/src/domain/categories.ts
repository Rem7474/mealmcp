import { expandLigatures } from './names.js';

/** Store aisles a product can be filed under. Free text is still allowed; these are the ones the UI knows. */
export const CATEGORIES = [
  'produce',
  'dairy',
  'meat_fish',
  'bakery',
  'pantry',
  'frozen',
  'drinks',
  'household',
  'hygiene',
  'baby',
  'pets',
  'home',
  'other',
] as const;
export type Category = (typeof CATEGORIES)[number];

/** Aisles that hold non-food items by default (cleaning, personal care, baby, pets, home). */
export const NON_FOOD_CATEGORIES = ['household', 'hygiene', 'baby', 'pets', 'home'] as const;
export type NonFoodCategory = (typeof NON_FOOD_CATEGORIES)[number];

const NON_FOOD_SET = new Set<string>(NON_FOOD_CATEGORIES);

const normalize = (s: string) =>
  expandLigatures(s.toLowerCase())
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const words = (list: string) => list.split('|');

// First match wins, so the more specific aisles come first ("lait de coco" stays an unavoidable edge case).
const KEYWORDS: [Category, string[]][] = [
  [
    'hygiene',
    words(
      'savon|shampoing|shampooing|dentifrice|brosse a dents|gel douche|deodorant|mouchoir|coton|rasoir|lame de rasoir|creme hydratante|baume a levres|serviette hygienique|tampon|protege slip|bain de bouche|fil dentaire|soap|shampoo|toothpaste|toothbrush|shower gel|body wash|tissue|razor|cotton pad|mouthwash|dental floss',
    ),
  ],
  ['baby', words('couche|lingette|lait infantile|petit pot|biberon|tetine|diaper|nappy|baby wipe|formula')],
  ['pets', words('croquette|litiere|patee|chat|chien|cat food|dog food|cat litter|pet food|kibble')],
  [
    'home',
    words(
      'pile|ampoule|papier cuisson|papier sulfurise|papier aluminium|film alimentaire|film etirable|sac congelation|bougie|allumette|briquet|scotch|colle|battery|light bulb|parchment paper|baking paper|aluminum foil|aluminium foil|cling film|plastic wrap|freezer bag|candle|match',
    ),
  ],
  [
    'household',
    words(
      'papier toilette|pq|essuie tout|sopalin|lessive|adoucissant|liquide vaisselle|tablette lave vaisselle|pastille lave vaisselle|eponge|sac poubelle|detergent|nettoyant|javel|desinfectant|detartrant|vinaigre menager|toilet paper|dish soap|dishwasher tablet|laundry|fabric softener|trash bag|bin bag|paper towel|sponge|bleach|cleaner',
    ),
  ],
  ['frozen', ['surgele', 'glace', 'frozen', 'ice cream']],
  [
    'drinks',
    [
      'eau',
      'jus',
      'vin',
      'biere',
      'soda',
      'cafe',
      'the',
      'sirop',
      'boisson',
      'limonade',
      'water',
      'juice',
      'wine',
      'beer',
      'coffee',
      'tea',
    ],
  ],
  [
    'dairy',
    [
      'lait',
      'beurre',
      'creme',
      'yaourt',
      'yogourt',
      'fromage',
      'gruyere',
      'emmental',
      'mozzarella',
      'parmesan',
      'oeuf',
      'skyr',
      'feta',
      'ricotta',
      'mascarpone',
      'milk',
      'butter',
      'cream',
      'yogurt',
      'cheese',
      'egg',
    ],
  ],
  [
    'meat_fish',
    [
      'poulet',
      'boeuf',
      'porc',
      'veau',
      'agneau',
      'dinde',
      'jambon',
      'lardon',
      'saucisse',
      'steak',
      'viande',
      'hache',
      'bacon',
      'saumon',
      'thon',
      'cabillaud',
      'poisson',
      'crevette',
      'merlu',
      'filet',
      'chicken',
      'beef',
      'pork',
      'lamb',
      'turkey',
      'ham',
      'sausage',
      'salmon',
      'tuna',
      'fish',
      'shrimp',
    ],
  ],
  ['bakery', ['pain', 'baguette', 'brioche', 'croissant', 'tortilla', 'wrap', 'bread', 'bun']],
  [
    'produce',
    [
      'pomme',
      'poire',
      'banane',
      'orange',
      'citron',
      'tomate',
      'carotte',
      'oignon',
      'ail',
      'echalote',
      'patate',
      'courgette',
      'aubergine',
      'poivron',
      'salade',
      'laitue',
      'epinard',
      'brocoli',
      'chou',
      'champignon',
      'concombre',
      'haricot vert',
      'poireau',
      'persil',
      'basilic',
      'coriandre',
      'ciboulette',
      'menthe',
      'fruit',
      'legume',
      'avocat',
      'fraise',
      'framboise',
      'myrtille',
      'raisin',
      'mangue',
      'gingembre',
      'radis',
      'navet',
      'betterave',
      'celeri',
      'fenouil',
      'courge',
      'potiron',
      'apple',
      'pear',
      'banana',
      'lemon',
      'tomato',
      'carrot',
      'onion',
      'garlic',
      'potato',
      'zucchini',
      'eggplant',
      'pepper',
      'lettuce',
      'spinach',
      'broccoli',
      'cabbage',
      'mushroom',
      'cucumber',
      'leek',
      'parsley',
      'basil',
      'cilantro',
      'mint',
      'avocado',
      'strawberry',
      'ginger',
    ],
  ],
  [
    'pantry',
    [
      'riz',
      'pate',
      'spaghetti',
      'farine',
      'sucre',
      'sel',
      'huile',
      'vinaigre',
      'conserve',
      'lentille',
      'pois chiche',
      'haricot',
      'semoule',
      'quinoa',
      'cereale',
      'sauce',
      'moutarde',
      'ketchup',
      'mayonnaise',
      'epice',
      'chocolat',
      'biscuit',
      'miel',
      'confiture',
      'noix',
      'amande',
      'levure',
      'bouillon',
      'concentre',
      'rice',
      'pasta',
      'flour',
      'sugar',
      'salt',
      'oil',
      'vinegar',
      'lentil',
      'chickpea',
      'spice',
      'honey',
      'jam',
      'nut',
      'yeast',
      'stock',
    ],
  ],
];

const matchers = KEYWORDS.map(([category, words]) => [category, words.map((w) => new RegExp(`(^| )${w}(s|x)?( |$)`))] as const);

/** A best guess at the aisle from the product name (French and English), or null when nothing matches. */
export function guessCategory(name: string): Category | null {
  const n = normalize(name);
  for (const [category, patterns] of matchers) if (patterns.some((p) => p.test(n))) return category;
  return null;
}

/** True when an aisle is one of the non-food aisles (cleaning, hygiene, baby, pets, home). */
export function isNonFoodCategory(category: string | null | undefined): boolean {
  return !!category && NON_FOOD_SET.has(category);
}

/** Effective food vs non-food classification: explicit flag wins, else inferred from the product's aisle or name. */
export function isFoodProduct(product: { name: string; category: string | null; isFood?: boolean | null }): boolean {
  if (product.isFood !== null && product.isFood !== undefined) return product.isFood;
  return !isNonFoodCategory(product.category ?? guessCategory(product.name));
}

/** Whether buying this product adds it to kitchen stock: explicit override wins, else true for food and false for non-food. */
export function tracksStock(product: {
  name: string;
  category: string | null;
  isFood?: boolean | null;
  trackStock?: boolean | null;
}): boolean {
  if (product.trackStock !== null && product.trackStock !== undefined) return product.trackStock;
  return isFoodProduct(product);
}
