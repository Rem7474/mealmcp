import { describe, expect, it } from 'vitest';
import { guessCategory } from './categories.js';
import { conflictsOf, guessAllergens } from './diet.js';
import { fold } from './names.js';

describe('French ligatures', () => {
  it('reads "œ" as "oe" when comparing and classifying names', () => {
    expect(fold('Œufs')).toBe(fold('oeuf'));
    expect(guessAllergens('Œuf')).toEqual(['eggs']);
    expect(conflictsOf('Rôti de bœuf', { diets: ['vegetarian'] })).toEqual(['diet:vegetarian']);
    expect(conflictsOf('Œufs', { avoid: ['oeuf'] })).toEqual(['avoid:oeuf']);
    expect(guessCategory('Œufs')).toBe('dairy');
  });
});
