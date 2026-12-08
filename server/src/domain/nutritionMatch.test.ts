import { describe, expect, it } from 'vitest';
import { closestHit } from './nutritionMatch.js';

const hit = (name: string, kcal = 40, per100 = {}, brands: string | null = null) => ({ name, brands, per100: { kcal, ...per100 } });
const pick = (name: string, ...hits: ReturnType<typeof hit>[]) => closestHit(name, hits)?.name ?? null;

describe('matching a product name to a catalogue entry', () => {
  it('refuses another food that only shares a word', () => {
    expect(pick('Beurre', hit('Petit Beurre'))).toBeNull();
    expect(pick('Colin surgelé', hit('Épinards surgelés'))).toBeNull();
    expect(pick('Oignon', hit('Oignon frit'))).toBeNull();
    expect(pick('Citron', hit('Citron Tea'), hit('Citronnade'))).toBeNull();
    expect(pick('Lait', hit('Lait en poudre'))).toBeNull();
    expect(pick('Citron', hit('Citron thé'))).toBeNull();
    expect(pick('Citron', hit('Thé au citron'))).toBeNull();
  });

  it('accepts plurals, the ligature, a leading "bio" and a prepared form that was asked for', () => {
    expect(pick('Œuf', hit('Oeufs'))).toBe('Oeufs');
    expect(pick('Carotte', hit('Bio carottes'))).toBe('Bio carottes');
    expect(pick('Bio carotte', hit('Carottes'))).toBe('Carottes');
    expect(pick('Sauce bolognaise', hit('Sauce Bolognaise'))).toBe('Sauce Bolognaise');
    expect(pick("Huile d'olive", hit("Huile d'olive vierge extra", 824, { fat: 92 }))).toBe("Huile d'olive vierge extra");
  });

  it('drops figures that do not add up', () => {
    expect(pick("Huile d'olive", hit("Huile d'olive", 824, { fat: 13 }))).toBeNull();
  });

  it('prefers the entry whose energy is close to the others', () => {
    const powder = hit('Patate douce', 387, { protein: 6, carbs: 89 });
    const raw = hit('Patates douces crues', 86, { carbs: 18 });
    const other = hit('Patates douces surgelées', 60, { carbs: 13 });
    expect(pick('Patate douce', powder, raw, other)).toBe('Patates douces crues');
  });
});
