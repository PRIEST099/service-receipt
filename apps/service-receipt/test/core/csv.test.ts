import { describe, expect, it } from 'vitest';
import { CSV_COLUMNS, csvCell, parseInvoiceCsv, serializeInvoiceCsv } from '../../src/core/csv';
import { invoiceId, stableLineId } from '../../src/core/ids';
import type { ParseCsvOptions, SkipReason } from '../../src/core/types';
import { c, makeHeader, makeLine, makeMilestoneLine } from '../helpers/builders';

const OPTS: ParseCsvOptions = {
  maxLines: 200,
  maxBytes: 262144,
  vendorId: 'vendor-1',
  submittedAt: '2026-12-01T09:00:00.000Z',
};

const HEAD = CSV_COLUMNS.join(',');

/** A template row; `over` replaces cells by column name. Cells are written verbatim. */
function row(over: Partial<Record<(typeof CSV_COLUMNS)[number], string>> = {}): string {
  const base: Record<(typeof CSV_COLUMNS)[number], string> = {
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

function csv(...rows: string[]): string {
  return [HEAD, ...rows].join('\n') + '\n';
}

function parse(text: string, opts: Partial<ParseCsvOptions> = {}) {
  return parseInvoiceCsv(text, { ...OPTS, ...opts });
}

/** Parse a one-row file and return the single skip reason (fails if the row was accepted). */
function skipReasonOf(over: Parameters<typeof row>[0]): SkipReason | undefined {
  const r = parse(csv(row(over)));
  expect(r.lines).toHaveLength(0);
  expect(r.skipped).toHaveLength(1);
  return r.skipped[0]?.reason;
}

describe('core/csv happy path', () => {
  it('parses a T&M line and a milestone line with header from opts and the file', () => {
    const r = parse(
      csv(
        row(),
        row({ line_no: '2', kind: 'MILESTONE', person: '', role: '', ticket: '', hours: '', rate: '', amount: '"$2,400.00"', milestone: 'M1', description: 'Milestone' }),
      ),
    );
    expect(r.warnings).toEqual([]);
    expect(r.skipped).toEqual([]);
    expect(r.header).toEqual({
      invoiceId: invoiceId('vendor-1', 'INV-2026-11'),
      vendorId: 'vendor-1',
      invoiceNumber: 'INV-2026-11',
      periodStart: '2026-11-01',
      periodEnd: '2026-11-30',
      submittedAt: '2026-12-01T09:00:00.000Z',
    });
    expect(r.lines).toHaveLength(2);
    const [tm, ms] = r.lines;
    const { id: _id, ...tmBody } = makeLine();
    expect(tm).toEqual({
      id: stableLineId(r.header!, tmBody, 0),
      lineNo: 1,
      kind: 'TM',
      personKey: 'alice',
      role: 'dev',
      ticketKey: 'CHK-1',
      minutes: 480,
      rateCents: 12_000,
      invoicedCents: 96_000,
      description: 'Checkout work',
    });
    expect(ms).toEqual({
      id: stableLineId(r.header!, { lineNo: 2, kind: 'MILESTONE', milestoneId: 'M1', invoicedCents: c(240_000), description: 'Milestone' }, 0),
      lineNo: 2,
      kind: 'MILESTONE',
      milestoneId: 'M1',
      invoicedCents: 240_000,
      description: 'Milestone',
    });
  });

  it('takes vendorId and submittedAt from opts, never from the file; a blank vendor cell is accepted', () => {
    const r = parse(csv(row({ vendor: '' })), { vendorId: 'acme', submittedAt: '2027-01-02T03:04:05.006Z' });
    expect(r.header?.vendorId).toBe('acme');
    expect(r.header?.submittedAt).toBe('2027-01-02T03:04:05.006Z');
    expect(r.header?.invoiceId).toBe(invoiceId('acme', 'INV-2026-11'));
    expect(r.lines).toHaveLength(1);
  });

  it('accepts the vendor cell in any case and with surrounding spaces', () => {
    expect(parse(csv(row({ vendor: ' VENDOR-1 ' }))).lines).toHaveLength(1);
  });

  it('accepts column names in any case with surrounding spaces', () => {
    const head = CSV_COLUMNS.map((n) => ` ${n.toUpperCase()} `).join(',');
    expect(parseInvoiceCsv(`${head}\n${row()}\n`, OPTS).lines).toHaveLength(1);
  });

  it('strips a UTF-8 BOM', () => {
    const r = parse('﻿' + csv(row()));
    expect(r.warnings).toEqual([]);
    expect(r.lines).toHaveLength(1);
  });

  it('reads CRLF and lone-CR line endings, and a file without a final newline', () => {
    const crlf = parse([HEAD, row(), row({ line_no: '2', ticket: 'CHK-2' })].join('\r\n') + '\r\n');
    expect(crlf.lines.map((l) => l.ticketKey)).toEqual(['CHK-1', 'CHK-2']);
    expect(crlf.lines[1]?.description).toBe('Checkout work');
    const cr = parse([HEAD, row(), row({ line_no: '2' })].join('\r'));
    expect(cr.lines).toHaveLength(2);
    const noFinal = parse([HEAD, row()].join('\n'));
    expect(noFinal.lines).toHaveLength(1);
    expect(noFinal.skipped).toEqual([]);
  });

  it('keeps commas, quotes and line breaks inside quoted cells', () => {
    const r = parse(csv(row({ description: '"Fix cart, checkout and ""express"" pay\r\nsecond line"' })));
    expect(r.skipped).toEqual([]);
    expect(r.lines[0]?.description).toBe('Fix cart, checkout and "express" pay\r\nsecond line');
  });

  it('reads quoted money with a currency symbol and thousands commas', () => {
    const r = parse(csv(row({ hours: '100', rate: '"$1,200.00"', amount: '"$120,000.00"' })));
    expect(r.skipped).toEqual([]);
    expect(r.lines[0]?.invoicedCents).toBe(12_000_000);
    expect(r.lines[0]?.rateCents).toBe(120_000);
  });

  it('upper-cases and trims ticket keys and trims every cell', () => {
    const r = parse(csv(row({ ticket: ' chk-12 ', person: ' alice ', role: ' dev ', description: '  spaced  ' })));
    expect(r.lines[0]).toMatchObject({ ticketKey: 'CHK-12', personKey: 'alice', role: 'dev', description: 'spaced' });
  });

  it('accepts a zero-hour line with a zero amount', () => {
    const r = parse(csv(row({ hours: '0', amount: '0' })));
    expect(r.lines[0]).toMatchObject({ minutes: 0, invoicedCents: 0 });
  });

  it('converts hours with two decimals once, half up, and checks the amount against mulRate', () => {
    // 0.33 h = 19.8 min -> 20 min; 20 min at $100/h = 3333.33 c -> 3333 c
    const r = parse(csv(row({ hours: '0.33', rate: '100', amount: '33.33' })));
    expect(r.skipped).toEqual([]);
    expect(r.lines[0]).toMatchObject({ minutes: 20, rateCents: 10_000, invoicedCents: 3_333 });
  });

  it('accepts kind in lower case and ignores cells the kind does not use', () => {
    const r = parse(csv(row({ kind: 'milestone', hours: '3', rate: '1', amount: '50', milestone: 'M2', ticket: 'CHK-1' })));
    expect(r.lines[0]).toEqual({
      id: expect.any(String),
      lineNo: 1,
      kind: 'MILESTONE',
      milestoneId: 'M2',
      invoicedCents: 5_000,
      description: 'Checkout work',
    });
  });

  it('header with only data-less rows yields no header and no lines', () => {
    const r = parse(`${HEAD}\n`);
    expect(r).toEqual({ header: null, lines: [], skipped: [], warnings: [] });
  });
});

describe('core/csv skip reasons', () => {
  it('EMPTY: a row with no non-blank cell, including a blank line', () => {
    const r = parse(csv(row(), ',,,,,,,,,,,,,', '', '  ,  ', row({ line_no: '2' })));
    expect(r.lines).toHaveLength(2);
    expect(r.skipped.map((s) => [s.row, s.reason])).toEqual([
      [3, 'EMPTY'],
      [4, 'EMPTY'],
      [5, 'EMPTY'],
    ]);
  });

  it('COLUMNS: wrong cell count (too few or a trailing extra comma)', () => {
    expect(parse(csv('INV-2026-11,vendor-1,2026-11-01')).skipped[0]?.reason).toBe('COLUMNS');
    expect(parse(csv(row() + ',')).skipped[0]?.reason).toBe('COLUMNS');
    // an unquoted decimal comma splits a cell: the count is wrong, nothing is guessed
    expect(parse(csv(row({ hours: '1,5' }))).skipped[0]?.reason).toBe('COLUMNS');
  });

  it('COLUMNS: a cell the line kind requires is blank', () => {
    for (const col of ['person', 'role', 'ticket', 'hours', 'rate', 'amount'] as const) {
      expect(skipReasonOf({ [col]: '' }), col).toBe('COLUMNS');
    }
    expect(skipReasonOf({ kind: 'MILESTONE', milestone: '' })).toBe('COLUMNS');
    expect(skipReasonOf({ kind: 'MILESTONE', milestone: 'M1', amount: '' })).toBe('COLUMNS');
    expect(skipReasonOf({ invoice_number: '' })).toBe('COLUMNS');
    expect(skipReasonOf({ period_end: '' })).toBe('COLUMNS');
  });

  it('COLUMNS: unknown kind, missing or zero line number', () => {
    expect(skipReasonOf({ kind: 'FIXED' })).toBe('COLUMNS');
    expect(skipReasonOf({ line_no: '' })).toBe('COLUMNS');
    expect(skipReasonOf({ line_no: '0' })).toBe('COLUMNS');
    expect(skipReasonOf({ line_no: '1.5' })).toBe('COLUMNS');
  });

  it('HOURS: hours that do not parse, including three decimals', () => {
    expect(skipReasonOf({ hours: 'eight' })).toBe('HOURS');
    expect(skipReasonOf({ hours: '1.255' })).toBe('HOURS');
    expect(skipReasonOf({ hours: '8h' })).toBe('HOURS');
  });

  it('RATE and AMOUNT: money that does not parse', () => {
    expect(skipReasonOf({ rate: 'USD120' })).toBe('RATE');
    expect(skipReasonOf({ rate: '120.001' })).toBe('RATE');
    expect(skipReasonOf({ amount: 'n/a' })).toBe('AMOUNT');
  });

  it('AMOUNT: a T&M amount that differs from mulRate(minutes, rate)', () => {
    expect(skipReasonOf({ amount: '960.01' })).toBe('AMOUNT');
    expect(skipReasonOf({ amount: '959.99' })).toBe('AMOUNT');
    // 0.33 h -> 20 min at $100/h = 3333 c; 33.34 is off by one cent
    expect(skipReasonOf({ hours: '0.33', rate: '100', amount: '33.34' })).toBe('AMOUNT');
  });

  it('AMOUNT: minutes x rate beyond the 2^53 guard is skipped, not thrown', () => {
    expect(skipReasonOf({ hours: '1000000000', rate: '90000000', amount: '1' })).toBe('AMOUNT');
  });

  it('NEGATIVE: a numeric cell below zero (credit notes are out of scope)', () => {
    expect(skipReasonOf({ amount: '-960.00' })).toBe('NEGATIVE');
    expect(skipReasonOf({ hours: '-8', amount: '0' })).toBe('NEGATIVE');
    expect(skipReasonOf({ rate: '-$120' })).toBe('NEGATIVE');
    expect(skipReasonOf({ line_no: '-3' })).toBe('NEGATIVE');
    expect(skipReasonOf({ kind: 'MILESTONE', milestone: 'M1', amount: '-2400' })).toBe('NEGATIVE');
  });

  it('TICKET_KEY: not a Jira key', () => {
    expect(skipReasonOf({ ticket: 'CHK1' })).toBe('TICKET_KEY');
    expect(skipReasonOf({ ticket: 'CHK-0' })).toBe('TICKET_KEY');
    expect(skipReasonOf({ ticket: '12-3' })).toBe('TICKET_KEY');
    expect(skipReasonOf({ ticket: 'https://x.atlassian.net/browse/CHK-1' })).toBe('TICKET_KEY');
  });

  it('FORMULA: a text cell starting with =, +, - or @ (formula injection)', () => {
    expect(skipReasonOf({ description: '=HYPERLINK(http://evil)' })).toBe('FORMULA');
    expect(skipReasonOf({ description: '+cmd' })).toBe('FORMULA');
    expect(skipReasonOf({ description: '-fixed' })).toBe('FORMULA');
    expect(skipReasonOf({ description: '@SUM(A1)' })).toBe('FORMULA');
    expect(skipReasonOf({ person: '=alice' })).toBe('FORMULA');
    expect(skipReasonOf({ ticket: '-CHK-1' })).toBe('FORMULA');
    expect(skipReasonOf({ description: '"  =1+1"' })).toBe('FORMULA');
  });

  it('FORMULA: a numeric cell holding a formula rather than a number', () => {
    expect(skipReasonOf({ amount: '=8*120' })).toBe('FORMULA');
    expect(skipReasonOf({ hours: '+8' })).toBe('FORMULA');
    expect(skipReasonOf({ rate: '@rate' })).toBe('FORMULA');
    expect(skipReasonOf({ amount: '-abc' })).toBe('FORMULA');
  });

  it('DUPLICATE: a line_no already accepted in this file; identical content under another line_no is kept', () => {
    const r = parse(csv(row(), row(), row({ line_no: '2' })));
    expect(r.lines.map((l) => l.lineNo)).toEqual([1, 2]);
    expect(r.skipped).toEqual([{ row: 3, reason: 'DUPLICATE', raw: row() }]);
  });

  it('DUPLICATE counts only accepted line numbers: a corrected row after a bad one is kept', () => {
    const r = parse(csv(row({ hours: 'x' }), row()));
    expect(r.lines).toHaveLength(1);
    expect(r.skipped.map((s) => s.reason)).toEqual(['HOURS']);
  });

  it('OVER_LIMIT: the 201st data row and later; empty rows do not count', () => {
    const rows = Array.from({ length: 203 }, (_, i) => row({ line_no: String(i + 1) }));
    rows.splice(10, 0, ',,,,,,,,,,,,,');
    const r = parse(csv(...rows));
    expect(r.lines).toHaveLength(200);
    expect(r.lines.at(-1)?.lineNo).toBe(200);
    const over = r.skipped.filter((s) => s.reason === 'OVER_LIMIT');
    expect(over.map((s) => s.row)).toEqual([203, 204, 205]);
    expect(r.skipped.filter((s) => s.reason === 'EMPTY').map((s) => s.row)).toEqual([12]);
  });

  it('exactly 200 data rows are all accepted', () => {
    const rows = Array.from({ length: 200 }, (_, i) => row({ line_no: String(i + 1) }));
    const r = parse(csv(...rows));
    expect(r.lines).toHaveLength(200);
    expect(r.skipped).toEqual([]);
    expect(r.warnings).toEqual([]);
  });

  it('every skip has a reason, its row number and its raw text; the rest is still ingested with a ROWS_SKIPPED warning', () => {
    const bad: [Parameters<typeof row>[0], SkipReason][] = [
      [{ line_no: '2', hours: 'x' }, 'HOURS'],
      [{ line_no: '3', rate: 'x' }, 'RATE'],
      [{ line_no: '4', amount: 'x' }, 'AMOUNT'],
      [{ line_no: '5', ticket: 'nokey' }, 'TICKET_KEY'],
      [{ line_no: '6', amount: '-1' }, 'NEGATIVE'],
      [{ line_no: '7', description: '=1' }, 'FORMULA'],
      [{ line_no: '1' }, 'DUPLICATE'],
      [{ line_no: '8', kind: '?' }, 'COLUMNS'],
    ];
    const rows = [row(), ...bad.map(([o]) => row(o)), ',,,,,,,,,,,,,', row({ line_no: '9' })];
    const r = parse(csv(...rows));
    expect(r.lines.map((l) => l.lineNo)).toEqual([1, 9]);
    expect(r.skipped.map((s) => s.reason)).toEqual([...bad.map(([, reason]) => reason), 'EMPTY']);
    r.skipped.forEach((s, i) => {
      expect(s.row).toBe(i + 3); // header is row 1, the good row is row 2
      expect(s.raw).toBe(rows[i + 1]);
    });
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]?.code).toBe('ROWS_SKIPPED');
    expect(r.warnings[0]?.message).toContain('9 rows skipped');
    expect(r.header).not.toBeNull();
  });

  it('row numbers count records, so a quoted multi-line cell is one row', () => {
    const r = parse(csv(row({ description: '"two\nlines"' }), row({ line_no: '2', hours: 'bad' })));
    expect(r.skipped).toEqual([{ row: 3, reason: 'HOURS', raw: row({ line_no: '2', hours: 'bad' }) }]);
  });
});

describe('core/csv file-level refusals', () => {
  const refused = (text: string, opts: Partial<ParseCsvOptions> = {}) => {
    const r = parse(text, opts);
    expect(r.header).toBeNull();
    expect(r.lines).toEqual([]);
    expect(r.skipped).toEqual([]);
    expect(r.warnings).toHaveLength(1);
    return r.warnings[0]!;
  };

  it('HEADER_MISMATCH: missing, renamed, reordered or extra columns', () => {
    expect(refused('').code).toBe('HEADER_MISMATCH');
    expect(refused('\n' + row()).code).toBe('HEADER_MISMATCH');
    expect(refused(csv(row()).replace('hours', 'hrs')).code).toBe('HEADER_MISMATCH');
    const swapped = HEAD.replace('person,role', 'role,person');
    expect(refused(`${swapped}\n${row()}\n`).code).toBe('HEADER_MISMATCH');
    expect(refused(`${HEAD},extra\n${row()},x\n`).code).toBe('HEADER_MISMATCH');
  });

  it('refuses a semicolon-delimited file instead of guessing the delimiter', () => {
    const text = [CSV_COLUMNS.join(';'), row().replace(/,/g, ';').replace('960.00', '960,00')].join('\n');
    const w = refused(text);
    expect(w.code).toBe('HEADER_MISMATCH');
    expect(w.row).toBe(1);
    expect(w.message).toMatch(/";"/);
  });

  it('refuses a decimal comma in hours, rate or amount instead of guessing', () => {
    for (const over of [{ amount: '"960,00"' }, { hours: '"8,0"' }, { rate: '"120,5"' }, { amount: '"1.234,56"' }, { amount: '"$960,5"' }]) {
      const w = refused(csv(row(), row({ line_no: '2', ...over })));
      expect(w.code, JSON.stringify(over)).toBe('HEADER_MISMATCH');
      expect(w.row).toBe(3);
      expect(w.message).toMatch(/decimal comma/);
    }
  });

  it('a thousands comma is not a decimal comma', () => {
    expect(parse(csv(row({ hours: '10', rate: '"1,000"', amount: '"10,000"' }))).lines).toHaveLength(1);
  });

  it('HEADER_MISMATCH: the vendor cell names a different vendor', () => {
    const w = refused(csv(row(), row({ line_no: '2', vendor: 'vendor-2' })));
    expect(w.code).toBe('HEADER_MISMATCH');
    expect(w.row).toBe(3);
    expect(refused(csv(row({ vendor: 'someone-else' }))).code).toBe('HEADER_MISMATCH');
  });

  it('HEADER_MISMATCH: an invalid period or invoice number on the first row', () => {
    expect(refused(csv(row({ period_start: '2026-11-31' }))).code).toBe('HEADER_MISMATCH');
    expect(refused(csv(row({ period_end: '30/11/2026' }))).code).toBe('HEADER_MISMATCH');
    expect(refused(csv(row({ period_start: '2026-12-01' }))).code).toBe('HEADER_MISMATCH'); // start after end
    expect(refused(csv(row({ invoice_number: '=cmd' }))).code).toBe('HEADER_MISMATCH');
    expect(refused(csv(row({ invoice_number: 'X'.repeat(61) }))).code).toBe('HEADER_MISMATCH');
  });

  it('accepts leap days and a one-day period', () => {
    // A leap day before the submission day (REV-3: a period may not end after submission).
    expect(parse(csv(row({ period_start: '2024-02-29', period_end: '2024-02-29' }))).lines).toHaveLength(1);
    expect(refused(csv(row({ period_start: '2027-02-29', period_end: '2027-03-01' }))).code).toBe('HEADER_MISMATCH');
  });

  it('refuses a period that ends after the submission day, and accepts one ending on it (REV-3)', () => {
    expect(parse(csv(row({ period_start: '2026-11-02', period_end: '2026-12-01' }))).lines).toHaveLength(1);
    const w = refused(csv(row({ period_start: '2026-11-02', period_end: '2026-12-02' })));
    expect(w).toMatchObject({ code: 'HEADER_MISMATCH', row: 2 });
    expect(w.message).toContain('after the invoice was submitted on 2026-12-01');
  });

  it('refuses a period longer than 92 days and accepts exactly 92 (REV-3)', () => {
    // 2026-08-31..2026-11-30 is 92 days inclusive.
    expect(parse(csv(row({ period_start: '2026-08-31', period_end: '2026-11-30' }))).lines).toHaveLength(1);
    const w = refused(csv(row({ period_start: '2026-08-30', period_end: '2026-11-30' })));
    expect(w).toMatchObject({ code: 'HEADER_MISMATCH', row: 2 });
    expect(w.message).toContain('longer than 92 days');
    expect(refused(csv(row({ period_start: '1900-01-01', period_end: '2026-11-30' }))).code).toBe('HEADER_MISMATCH');
  });

  it('MIXED_HEADER: a row with a different invoice number', () => {
    const w = refused(csv(row(), row({ line_no: '2', invoice_number: 'INV-2026-10' })));
    expect(w).toMatchObject({ code: 'MIXED_HEADER', row: 3 });
  });

  it('MIXED_HEADER: a row with a different period start or end', () => {
    expect(refused(csv(row(), row({ line_no: '2', period_start: '2026-10-01' }))).code).toBe('MIXED_HEADER');
    expect(refused(csv(row(), row({ line_no: '2', period_end: '2026-11-29' }))).code).toBe('MIXED_HEADER');
  });

  it('the invoice number compares trimmed and case-insensitively across rows', () => {
    const r = parse(csv(row(), row({ line_no: '2', invoice_number: ' inv-2026-11 ' })));
    expect(r.lines).toHaveLength(2);
    expect(r.header?.invoiceNumber).toBe('INV-2026-11');
  });

  it('the header comes from the first complete row, after any skipped ones', () => {
    const r = parse(csv('short,row', row({ invoice_number: '' }), row({ line_no: '2' })));
    expect(r.header?.invoiceNumber).toBe('INV-2026-11');
    expect(r.skipped.map((s) => s.reason)).toEqual(['COLUMNS', 'COLUMNS']);
    expect(r.lines).toHaveLength(1);
  });

  it('refuses a file over maxBytes, counting UTF-8 bytes', () => {
    const big = csv(row({ description: 'x'.repeat(262144) }));
    const w = refused(big);
    expect(w.code).toBe('HEADER_MISMATCH');
    expect(w.message).toMatch(/262144/);
    // exactly at the limit is fine; one multi-byte character over is not
    const base = csv(row({ description: '' }));
    const pad = 262144 - base.length;
    const atLimit = csv(row({ description: 'y'.repeat(pad) }));
    expect(atLimit.length).toBe(262144);
    expect(parse(atLimit).lines).toHaveLength(1);
    const overByMultibyte = csv(row({ description: 'y'.repeat(pad - 1) + 'é' }));
    expect(overByMultibyte.length).toBe(262144);
    expect(refused(overByMultibyte).code).toBe('HEADER_MISMATCH');
  });
});

describe('core/csv line ids', () => {
  it('ids are stableLineId(header, line, occurrence); occurrence separates identical rows', () => {
    const r = parse(csv(row(), row({ line_no: '2' }), row({ line_no: '3', ticket: 'CHK-2' })));
    const h = r.header!;
    const [a, b, d] = r.lines;
    expect(a?.id).toBe(stableLineId(h, a!, 0));
    expect(b?.id).toBe(stableLineId(h, b!, 1));
    expect(d?.id).toBe(stableLineId(h, d!, 0));
    expect(new Set(r.lines.map((l) => l.id)).size).toBe(3);
  });

  it('re-parsing the same file gives the same ids; case and spacing of keys do not change them', () => {
    const one = parse(csv(row(), row({ line_no: '2', ticket: 'CHK-2' })));
    const two = parse(csv(row({ ticket: ' chk-1', invoice_number: 'inv-2026-11 ' }), row({ line_no: '2', ticket: 'chk-2 ' })));
    expect(two.lines.map((l) => l.id)).toEqual(one.lines.map((l) => l.id));
    expect(two.header?.invoiceId).toBe(one.header?.invoiceId);
  });
});

describe('core/csv serializeInvoiceCsv and csvCell', () => {
  it('serialize then parse returns the same header fields and lines', () => {
    const header = makeHeader({ invoiceId: invoiceId('vendor-1', 'INV-2026-11') });
    const lines = [
      makeLine({ description: 'Has, comma and "quotes"' }),
      makeLine({ lineNo: 2, minutes: 20, rateCents: c(10_000), invoicedCents: c(3_333), description: '' }),
      makeMilestoneLine({ lineNo: 3 }),
    ];
    const text = serializeInvoiceCsv(header, lines);
    expect(text.split('\r\n')[0]).toBe(HEAD);
    const r = parse(text);
    expect(r.skipped).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.header).toEqual(header);
    expect(r.lines.map(({ id: _id, ...rest }) => rest)).toEqual(lines.map(({ id: _id, ...rest }) => rest));
  });

  it('csvCell quotes commas, quotes and line breaks', () => {
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('two\nlines')).toBe('"two\nlines"');
    expect(csvCell('cr\rhere')).toBe('"cr\rhere"');
    expect(csvCell('')).toBe('');
  });

  it('csvCell neutralises formula starts with a single quote', () => {
    expect(csvCell('=1+1')).toBe("'=1+1");
    expect(csvCell('+1')).toBe("'+1");
    expect(csvCell('-5.00')).toBe("'-5.00");
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(csvCell(' =1')).toBe("' =1");
    expect(csvCell('=HYPERLINK("x",y)')).toBe('"\'=HYPERLINK(""x"",y)"');
    expect(csvCell('a=b')).toBe('a=b');
  });

  it('a neutralised formula cell parses back as text, never as a formula', () => {
    const r = parse(csv(row({ description: csvCell('=1+1') })));
    expect(r.skipped).toEqual([]);
    expect(r.lines[0]?.description).toBe("'=1+1");
  });
});

describe('core/csv unbalanced quotes (REV-9): no row vanishes', () => {
  it('a quote never closed in a middle row skips that row as COLUMNS and keeps every row after it', () => {
    const bad = row({ line_no: '2', ticket: 'CHK-2', description: '"Login fix for 8in monitor' });
    const r = parse(csv(row(), bad, row({ line_no: '3', ticket: 'CHK-3' }), row({ line_no: '4', ticket: 'CHK-4' })));
    expect(r.lines.map((l) => l.lineNo)).toEqual([1, 3, 4]);
    expect(r.skipped).toEqual([{ row: 3, reason: 'COLUMNS', raw: bad }]);
    expect(r.warnings.map((w) => w.code)).toEqual(['ROWS_SKIPPED']);
    expect(r.lines.find((l) => l.lineNo === 3)?.description).toBe('Checkout work');
  });

  it('a quote that opens in one row and closes in a later one skips only the opening row', () => {
    const opener = row({ line_no: '1', description: '"Starts here' });
    const r = parse(csv(opener, row({ line_no: '2', ticket: 'CHK-2', description: 'ends here"' })));
    expect(r.skipped).toEqual([{ row: 2, reason: 'COLUMNS', raw: opener }]);
    expect(r.lines.map((l) => l.lineNo)).toEqual([2]);
    expect(r.lines[0]?.description).toBe('ends here"');
  });

  it('a quote never closed on the last row skips that row, with or without a final line break', () => {
    const last = row({ line_no: '2', ticket: 'CHK-2', description: '"no end' });
    for (const text of [csv(row(), last), [HEAD, row(), last].join('\n')]) {
      const r = parse(text);
      expect(r.lines.map((l) => l.lineNo)).toEqual([1]);
      expect(r.skipped).toEqual([{ row: 3, reason: 'COLUMNS', raw: last }]);
    }
  });

  it('a genuine multi-line quoted description is still one row', () => {
    const r = parse(csv(row({ description: '"first line\nsecond, third line"' }), row({ line_no: '2', ticket: 'CHK-2' })));
    expect(r.skipped).toEqual([]);
    expect(r.lines.map((l) => l.description)).toEqual(['first line\nsecond, third line', 'Checkout work']);
  });
});

describe('core/csv maxBytes counts UTF-8 bytes of 4-byte characters and lone surrogates', () => {
  const MAX = OPTS.maxBytes;
  /** A one-row file whose description is `unit` repeated, padded with 'a' to exactly `bytes`. */
  function fileOf(bytes: number, unit: string, unitBytes: number): string {
    const base = csv(row({ description: '' }));
    const room = bytes - Buffer.byteLength(base, 'utf8');
    const text = csv(row({ description: unit.repeat(Math.floor(room / unitBytes)) + 'a'.repeat(room % unitBytes) }));
    expect(Buffer.byteLength(text, 'utf8')).toBe(bytes);
    return text;
  }

  it('emoji (surrogate pairs, 4 bytes each): exactly maxBytes is accepted, one byte more is refused', () => {
    expect(parse(fileOf(MAX, '\u{1F600}', 4)).lines).toHaveLength(1);
    const r = parse(fileOf(MAX + 1, '\u{1F600}', 4));
    expect(r.header).toBeNull();
    expect(r.warnings).toEqual([{ code: 'HEADER_MISMATCH', message: `The file is ${MAX + 1} bytes; the limit is ${MAX} bytes.` }]);
  });

  it('a lone surrogate counts 3 bytes, as UTF-8 encoding writes it (U+FFFD)', () => {
    expect(parse(fileOf(MAX, '\uD800', 3)).lines).toHaveLength(1);
    expect(parse(fileOf(MAX + 1, '\uD800', 3)).header).toBeNull();
  });
});
