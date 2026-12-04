import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CSV_COLUMNS, parseInvoiceCsv, serializeInvoiceCsv } from '../../src/core/csv';
import { invoiceId, stableLineId } from '../../src/core/ids';
import { cents, mulRate } from '../../src/core/money';
import type { InvoiceHeader, InvoiceLine, ParseCsvOptions, SkipReason } from '../../src/core/types';

const VENDOR = 'vendor-1';
const OPTS: ParseCsvOptions = { maxLines: 200, maxBytes: 262144, vendorId: VENDOR, submittedAt: '2026-12-01T09:00:00.000Z' };
const DAY_MS = 86_400_000;
const BASE = Date.UTC(2020, 0, 1); // test-only date arithmetic; core never reads a clock

const isoDay = (offset: number): string => new Date(BASE + offset * DAY_MS).toISOString().slice(0, 10);

const headerArb: fc.Arbitrary<InvoiceHeader> = fc
  .record({
    invoiceNumber: fc.stringMatching(/^[A-Za-z0-9][A-Za-z0-9/._-]{0,30}$/),
    // Periods end before OPTS.submittedAt (2026-12-01): the parser refuses a period that ends after
    // the submission day (REV-3). 2_400 + 60 days from 2020-01-01 is 2026-09-27.
    start: fc.integer({ min: 0, max: 2_400 }),
    len: fc.integer({ min: 0, max: 60 }),
  })
  .map(({ invoiceNumber, start, len }) => ({
    invoiceId: invoiceId(VENDOR, invoiceNumber),
    vendorId: VENDOR,
    invoiceNumber,
    periodStart: isoDay(start),
    periodEnd: isoDay(start + len),
    submittedAt: OPTS.submittedAt,
  }));

/** Free text the parser keeps as-is: already trimmed, not a formula start; may hold commas, quotes, line breaks. */
const descriptionArb = fc
  .string({
    unit: fc.constantFrom('a', 'Z', '7', ' ', ',', '"', '\n', '\r\n', '.', '-', '=', '@', '+', 'é', '€', '\''),
    maxLength: 30,
  })
  .filter((s) => s === s.trim() && !/^[=+\-@]/.test(s));

type LineBody = Omit<InvoiceLine, 'id' | 'lineNo'>;

const tmArb: fc.Arbitrary<LineBody> = fc
  .record({
    personKey: fc.stringMatching(/^[a-z][a-z0-9._]{0,12}$/),
    role: fc.constantFrom('dev', 'qa', 'lead', 'Senior Dev'),
    ticketKey: fc.stringMatching(/^[A-Z][A-Z0-9]{1,5}-[1-9][0-9]{0,4}$/),
    minutes: fc.integer({ min: 0, max: 200_000 }),
    rate: fc.integer({ min: 0, max: 5_000_000 }),
    description: descriptionArb,
  })
  .map(({ personKey, role, ticketKey, minutes, rate, description }) => ({
    kind: 'TM' as const,
    personKey,
    role,
    ticketKey,
    minutes,
    rateCents: cents(rate),
    invoicedCents: mulRate(minutes, cents(rate)),
    description,
  }));

const milestoneArb: fc.Arbitrary<LineBody> = fc
  .record({
    milestoneId: fc.stringMatching(/^[A-Za-z0-9][A-Za-z0-9_]{0,10}$/),
    amount: fc.integer({ min: 0, max: 1_000_000_000_000 }),
    description: descriptionArb,
  })
  .map(({ milestoneId, amount, description }) => ({
    kind: 'MILESTONE' as const,
    milestoneId,
    invoicedCents: cents(amount),
    description,
  }));

const linesArb: fc.Arbitrary<InvoiceLine[]> = fc
  .uniqueArray(fc.integer({ min: 1, max: 100_000 }), { minLength: 1, maxLength: 40 })
  .chain((lineNos) =>
    fc.tuple(...lineNos.map(() => fc.oneof(tmArb, milestoneArb))).map((bodies) =>
      bodies.map((b, i) => ({ id: '', lineNo: lineNos[i]!, ...b })),
    ),
  );

const strip = ({ id: _id, ...rest }: InvoiceLine) => rest;

describe('property: csv', () => {
  it('parse(serialize(x)) = x over generated valid lines', () => {
    fc.assert(
      fc.property(headerArb, linesArb, (header, lines) => {
        const r = parseInvoiceCsv(serializeInvoiceCsv(header, lines), OPTS);
        expect(r.warnings).toEqual([]);
        expect(r.skipped).toEqual([]);
        expect(r.header).toEqual(header);
        expect(r.lines.map(strip)).toEqual(lines.map(strip));
      }),
      { numRuns: 200 },
    );
  });

  it('parsed ids are stableLineId with the occurrence of each identity, all distinct, and re-parsing gives the same ids', () => {
    fc.assert(
      fc.property(headerArb, linesArb, (header, lines) => {
        const text = serializeInvoiceCsv(header, lines);
        const r = parseInvoiceCsv(text, OPTS);
        const seen = new Map<string, number>();
        for (const l of r.lines) {
          const key = [l.kind, l.personKey ?? '', l.ticketKey ?? '', l.milestoneId ?? ''].join('|');
          const occ = seen.get(key) ?? 0;
          seen.set(key, occ + 1);
          expect(l.id).toBe(stableLineId(header, l, occ));
        }
        expect(new Set(r.lines.map((l) => l.id)).size).toBe(r.lines.length);
        expect(parseInvoiceCsv(text, OPTS).lines.map((l) => l.id)).toEqual(r.lines.map((l) => l.id));
      }),
      { numRuns: 100 },
    );
  });

  it('every data row is either a line or a skip with a reason; the two never overlap', () => {
    const SKIPS: readonly SkipReason[] = ['EMPTY', 'COLUMNS', 'HOURS', 'RATE', 'AMOUNT', 'TICKET_KEY', 'NEGATIVE', 'FORMULA', 'DUPLICATE', 'OVER_LIMIT'];
    const pools: Record<(typeof CSV_COLUMNS)[number], string[]> = {
      invoice_number: ['INV-1', 'inv-1', ''],
      vendor: [VENDOR, ''],
      period_start: ['2026-11-01'],
      period_end: ['2026-11-30', ''],
      line_no: ['1', '2', '3', '0', '-1', 'x', ''],
      kind: ['TM', 'MILESTONE', 'tm', 'other', ''],
      person: ['alice', '=bob', ''],
      role: ['dev', ''],
      ticket: ['CHK-1', 'chk-2', 'nokey', '-CHK-3', ''],
      hours: ['1', '0.5', '1.255', '-1', 'abc', '=1', ''],
      rate: ['100', '$100.00', '-5', 'x', ''],
      amount: ['100', '50', '100.00', '-100', 'y', '@a', ''],
      milestone: ['M1', ''],
      description: ['ok', '-dash', 'text', ''],
    };
    const rowArb = fc.oneof(
      { weight: 9, arbitrary: fc.tuple(...CSV_COLUMNS.map((col) => fc.constantFrom(...pools[col]))).map((cells) => cells.join(',')) },
      { weight: 1, arbitrary: fc.constantFrom('', ',,,', 'a,b') },
    );
    fc.assert(
      fc.property(fc.array(rowArb, { maxLength: 30 }), fc.integer({ min: 1, max: 30 }), (rows, limit) => {
        const text = [CSV_COLUMNS.join(','), ...rows].join('\n') + '\n';
        const r = parseInvoiceCsv(text, { ...OPTS, maxLines: limit as 200 });
        expect(r.warnings.some((w) => w.code === 'HEADER_MISMATCH')).toBe(false);
        expect(r.lines.length + r.skipped.length).toBe(rows.length);
        const skippedRows = r.skipped.map((s) => s.row);
        expect(new Set(skippedRows).size).toBe(skippedRows.length);
        for (const s of r.skipped) {
          expect(SKIPS).toContain(s.reason);
          expect(s.raw).toBe(rows[s.row - 2]);
        }
        expect(r.lines.length).toBeLessThanOrEqual(limit);
        expect(new Set(r.lines.map((l) => l.lineNo)).size).toBe(r.lines.length);
        expect(r.warnings.some((w) => w.code === 'ROWS_SKIPPED')).toBe(r.skipped.length > 0);
        for (const l of r.lines) {
          expect(Number.isSafeInteger(l.invoicedCents) && l.invoicedCents >= 0).toBe(true);
          if (l.kind === 'TM') expect(l.invoicedCents).toBe(mulRate(l.minutes!, l.rateCents!));
        }
      }),
      { numRuns: 300 },
    );
  });
});
