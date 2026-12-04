// Adversarial review helpers (test-only). Not part of the frozen builders.
import { CSV_COLUMNS } from '../../src/core/csv';
import type { ParseCsvOptions } from '../../src/core/types';

export const OPTS: ParseCsvOptions = {
  maxLines: 200,
  maxBytes: 262144,
  vendorId: 'vendor-1',
  submittedAt: '2026-12-01T09:00:00.000Z',
};

export const HEAD = CSV_COLUMNS.join(',');
export type Col = (typeof CSV_COLUMNS)[number];

/** A template row; cells are written verbatim (no escaping). */
export function row(over: Partial<Record<Col, string>> = {}): string {
  const base: Record<Col, string> = {
    invoice_number: 'INV-2026-11',
    vendor: 'vendor-1',
    period_start: '2026-11-01',
    period_end: '2026-11-30',
    line_no: '1',
    kind: 'TM',
    person: 'alice',
    role: 'dev',
    ticket: 'CHK-1',
    hours: '8',
    rate: '120.00',
    amount: '960.00',
    milestone: '',
    description: 'Checkout work',
  };
  const v = { ...base, ...over };
  return CSV_COLUMNS.map((col) => v[col]).join(',');
}

export function csv(...rows: string[]): string {
  return [HEAD, ...rows].join('\n') + '\n';
}
