// Invoice-level money totals (added by the scaffold, DECISIONS.md D-006).
import { sumCents } from './money';
import type { Cents, InvoiceSnapshot, InvoiceTotals, LineRecord } from './types';

/** Sums each bucket over every line. */
export function invoiceTotals(snap: InvoiceSnapshot): InvoiceTotals {
  const sum = (pick: (l: LineRecord) => Cents): Cents => sumCents(snap.lines.map(pick));
  return {
    invoicedCents: sum((l) => l.invoicedCents),
    releasedCents: sum((l) => l.releasedCents),
    heldCents: sum((l) => l.heldCents),
    disputedCents: sum((l) => l.disputedCents),
    creditedCents: sum((l) => l.creditedCents),
  };
}

/** released + held + credited = invoiced and 0 <= disputed <= held, all buckets >= 0. */
export function lineInvariantHolds(line: LineRecord): boolean {
  const buckets = [line.invoicedCents, line.releasedCents, line.heldCents, line.disputedCents, line.creditedCents];
  if (!buckets.every((b) => Number.isSafeInteger(b) && b >= 0)) return false;
  if (line.disputedCents > line.heldCents) return false;
  return line.releasedCents + line.heldCents + line.creditedCents === line.invoicedCents;
}
