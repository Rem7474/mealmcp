import { describe, expect, it } from 'vitest';
import { typicalPieceWeight } from './pieceWeights.js';

describe('typical weight of a piece', () => {
  it('matches a whole name, whatever the case, accents, ligature or plural', () => {
    expect(typicalPieceWeight(['Œufs'])).toBe(55);
    expect(typicalPieceWeight(['Pommes de terre'])).toBe(150);
    expect(typicalPieceWeight(['Échalotes'])).toBe(25);
  });

  it('does not guess from part of a name, and tries the aliases', () => {
    expect(typicalPieceWeight(['Oignon frit'])).toBeNull();
    expect(typicalPieceWeight(['Citron vert'])).toBeNull();
    expect(typicalPieceWeight(['BIO X6', 'oeufs'])).toBe(55);
  });
});
