import { type Conversions, convertQuantity } from '../domain/convert.js';
import { effectiveExpiry, expiryState, printedDate, type ShelfLifeLine, type ShelfLifeProduct } from './shelfLife.js';
import type { StockService } from './stock.js';

/**
 * An in-memory copy of the stock that can be used up meal after meal, without writing anything. Quantities are in the
 * stock frame (label grams); callers convert drained weights before and after. Lines are used in the order cooking
 * uses them (see stock.consume): opened packs first, then the soonest expiry, then the oldest.
 */

type Line = ReturnType<StockService['list']>[number];
export type LedgerProduct = { id: number } & Conversions & ShelfLifeProduct;

/** A line whose date falls before the day it is needed. `usable` is false past a use-by date: it does not count. */
export interface ExpiredUse {
  stockId: number;
  expiresOn: string;
  usable: boolean;
}

const EPSILON = 1e-6;

const useFirst = (a: Line, b: Line) =>
  Number(!a.openedOn) - Number(!b.openedOn) ||
  Number(!a.expiresOn) - Number(!b.expiresOn) ||
  (a.expiresOn ?? '').localeCompare(b.expiresOn ?? '') ||
  a.addedOn.localeCompare(b.addedOn) ||
  a.id - b.id;

const unusable = (line: Line, date: string) => expiryState(line, date) === 'discard';

export function createLedger(stockLines: Line[]) {
  let lines = stockLines.map((l) => ({ ...l }));
  const of = (productId: number) => lines.filter((l) => l.productId === productId && !l.approximate && l.quantity > EPSILON);

  /** Opening a pack on `date` starts its opened shelf life, exactly as cooking does. */
  const opened = (line: Line, quantity: number, date: string, product: LedgerProduct): Line => {
    const next: Line & ShelfLifeLine = { ...line, quantity, openedOn: date };
    return { ...next, expiresOn: effectiveExpiry(next, product), printedExpiresOn: printedDate(line, product) };
  };

  return {
    /** True when a "plenty of it" marker exists: whatever is needed is there. */
    hasApproximate: (productId: number) => lines.some((l) => l.productId === productId && l.approximate),

    /** What could still be used on `date`, in `unit`, and how much of it is in opened packs. */
    left(product: LedgerProduct, unit: string, date: string) {
      let total = 0;
      let inOpened = 0;
      for (const line of of(product.id)) {
        if (unusable(line, date)) continue;
        const quantity = convertQuantity(line.quantity, line.unit, unit, product) ?? 0;
        total += quantity;
        if (line.openedOn) inOpened += quantity;
      }
      return { total, opened: inOpened };
    },

    /**
     * Uses up `requested` of a product on `date`. Returns what could not be found and the dated lines that matter: the
     * ones used past their date, and those that could not count when that leaves something missing.
     */
    take(product: LedgerProduct, requested: number, unit: string, date: string) {
      let remaining = requested;
      const expired: ExpiredUse[] = [];
      for (const line of of(product.id).sort(useFirst)) {
        if (remaining <= EPSILON) break;
        const wanted = convertQuantity(remaining, unit, line.unit, product);
        if (wanted === null) continue;
        if (line.expiresOn && line.expiresOn < date) {
          const usable = !unusable(line, date);
          expired.push({ stockId: line.id, expiresOn: line.expiresOn, usable });
          if (!usable) continue;
        }
        const take = Math.min(line.quantity, wanted);
        remaining = Math.max(0, remaining - (convertQuantity(take, line.unit, unit, product) ?? 0));
        const size = line.packSize;
        if (size && !line.openedOn && take < line.quantity - EPSILON) {
          // Whole packs go first; a part of a pack opens the next one.
          const whole = Math.floor(take / size + EPSILON);
          const part = take - whole * size;
          line.quantity -= whole * size;
          if (part > EPSILON) {
            line.quantity = Math.max(0, line.quantity - size);
            lines.push(opened(line, size - part, date, product));
          }
        } else line.quantity -= take;
      }
      lines = lines.filter((l) => l.approximate || l.quantity > EPSILON);
      const missing = remaining > EPSILON ? remaining : 0;
      return { missing, expired: missing ? expired : expired.filter((e) => e.usable) };
    },
  };
}

export type Ledger = ReturnType<typeof createLedger>;
