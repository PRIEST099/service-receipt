// The instant after which evidence no longer backs an invoice (ARCHITECTURE.md section 3,
// lateEvidence row): min(submittedAt, end of day of periodEnd + graceDays). Shared by
// lateEvidence and noFootprint (REV-2), so a footprint made after that instant clears nothing.
import type { InvoiceHeader } from '../types';

export const DAY_MS = 86_400_000;

/** UTC milliseconds of 00:00:00.000 on the day, or NaN. */
export const startOfDay = (d: string): number => Date.parse(`${d}T00:00:00.000Z`);

/** UTC milliseconds of 23:59:59.999 on the day, or NaN. */
export const endOfDay = (d: string): number => Date.parse(`${d}T23:59:59.999Z`);

/**
 * The cutoff in UTC milliseconds, or NaN when the period does not parse. An unparseable
 * `submittedAt` leaves the grace cutoff; negative `graceDays` count as 0 (RMF-8).
 */
export function evidenceCutoffMs(invoice: InvoiceHeader, graceDays: number): number {
  const to = endOfDay(invoice.periodEnd);
  if (Number.isNaN(to)) return Number.NaN;
  const graceEnd = to + Math.max(0, Number.isFinite(graceDays) ? graceDays : 0) * DAY_MS;
  const submitted = Date.parse(invoice.submittedAt);
  return Number.isNaN(submitted) ? graceEnd : Math.min(submitted, graceEnd);
}
