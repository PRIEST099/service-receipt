// Invoice CSV import (template columns below). PURE: text in, values out.
import { asciiUpper, invoiceId, normInvoiceNumber, stableLineId } from './ids';
import { cents, centsToDecimal, minutesToHours, mulRate, parseHoursToMinutes, parseMoneyCents } from './money';
import type {
  Cents,
  ImportWarning,
  InvoiceHeader,
  InvoiceLine,
  LineKind,
  ParseCsvOptions,
  ParseCsvResult,
  SkippedRow,
  SkipReason,
} from './types';

export const CSV_COLUMNS = [
  'invoice_number',
  'vendor',
  'period_start',
  'period_end',
  'line_no',
  'kind',
  'person',
  'role',
  'ticket',
  'hours',
  'rate',
  'amount',
  'milestone',
  'description',
] as const;

export type CsvColumn = (typeof CSV_COLUMNS)[number];

export const MAX_LINES = 200;
export const MAX_BYTES = 262144;

/** Jira issue key after upper-casing, e.g. "CHK-12". */
export const JIRA_KEY_RE = /^[A-Z][A-Z0-9_]+-[1-9][0-9]*$/;

/** Longest invoice number the store accepts (invoices.invoice_number VARCHAR(60)). */
const MAX_INVOICE_NUMBER = 60;

/** A cell whose first non-blank character would start a spreadsheet formula. */
const FORMULA_START_RE = /^\s*[=+\-@]/;

/** Numeric template columns: a leading '-' there means a negative number, not a formula. */
const NUMERIC_COLUMNS: ReadonlySet<CsvColumn> = new Set<CsvColumn>(['line_no', 'hours', 'rate', 'amount']);

/** "12,50", "1,5", "1.234,56", "$12,5": a decimal comma, which is refused rather than guessed. */
const DECIMAL_COMMA_RE = /^-?\$?(?:\d{1,3}(?:\.\d{3})+|\d+),\d{1,2}$/;

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Longest period one invoice may cover, inclusive (REV-3): a calendar quarter. A period is
 * written by the vendor, so it is bounded rather than trusted.
 */
export const MAX_PERIOD_DAYS = 92;

const DAY_MS = 86_400_000;

const SKIP_ORDER: readonly SkipReason[] = [
  'EMPTY',
  'COLUMNS',
  'FORMULA',
  'NEGATIVE',
  'HOURS',
  'RATE',
  'AMOUNT',
  'TICKET_KEY',
  'DUPLICATE',
  'OVER_LIMIT',
];

interface RawRecord {
  /** 1-based record number in the file; the column header is row 1. */
  row: number;
  cells: string[];
  /** The record's source text without its line terminator. */
  raw: string;
  /**
   * The record's quote was never closed, or ran over a following line holding a whole template
   * row (REV-9). Only its first physical line is kept (as `raw` and the single cell); reading
   * resumes on the next physical line, and the parser skips this record as COLUMNS.
   */
  broken: boolean;
}

/** UTF-8 byte length without Buffer or TextEncoder. */
function utf8Length(s: string): number {
  let bytes = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) bytes += 1;
    else if (c < 0x800) bytes += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const d = s.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) {
        bytes += 4;
        i++;
      } else bytes += 3;
    } else bytes += 3;
  }
  return bytes;
}

/**
 * A record whose quoted cell runs over a following line holding a whole template row (at least
 * 13 commas) has swallowed that row: an unbalanced quote, not a multi-line description (REV-9).
 */
function swallowsRows(raw: string): boolean {
  const physical = raw.split(/\r\n|\r|\n/);
  return physical.slice(1).some((l) => (l.match(/,/g)?.length ?? 0) >= CSV_COLUMNS.length - 1);
}

/** Index of the first CR or LF at or after `from`, or the text length. */
function firstLineBreak(text: string, from: number): number {
  for (let j = from; j < text.length; j++) if (text[j] === '\n' || text[j] === '\r') return j;
  return text.length;
}

/**
 * RFC 4180 records: comma delimiter, '"' quoting with '""' escapes, quoted cells may hold
 * commas and line breaks. Records end at LF, CRLF or a lone CR. A final line terminator does
 * not start another record. Characters after a closing quote are kept literally. A record whose
 * quote never closes, or swallows whole rows, is cut back to its first physical line and marked
 * `broken` (REV-9).
 */
function readRecords(text: string): RawRecord[] {
  const records: RawRecord[] = [];
  const n = text.length;
  let i = 0;
  let row = 0;
  while (i < n) {
    const start = i;
    const cells: string[] = [];
    let cell = '';
    let inQuotes = false;
    let atCellStart = true;
    let end = n;
    let next = n;
    while (i < n) {
      const ch = text[i];
      if (inQuotes) {
        if (ch === '"') {
          if (text[i + 1] === '"') {
            cell += '"';
            i += 2;
          } else {
            inQuotes = false;
            i += 1;
          }
        } else {
          cell += ch;
          i += 1;
        }
        continue;
      }
      if (ch === '"' && atCellStart) {
        inQuotes = true;
        atCellStart = false;
        i += 1;
      } else if (ch === ',') {
        cells.push(cell);
        cell = '';
        atCellStart = true;
        i += 1;
      } else if (ch === '\n' || ch === '\r') {
        end = i;
        next = ch === '\r' && text[i + 1] === '\n' ? i + 2 : i + 1;
        break;
      } else {
        cell += ch;
        atCellStart = false;
        i += 1;
      }
    }
    cells.push(cell);
    row += 1;
    const raw = text.slice(start, end);
    if (inQuotes || swallowsRows(raw)) {
      // Re-read from the next physical line so the rows the quote swallowed are not lost.
      const lb = firstLineBreak(text, start);
      const line = text.slice(start, lb);
      records.push({ row, cells: [line], raw: line, broken: true });
      i = lb >= n ? n : text[lb] === '\r' && text[lb + 1] === '\n' ? lb + 2 : lb + 1;
      continue;
    }
    records.push({ row, cells, raw, broken: false });
    i = next;
  }
  return records;
}

function isIsoDate(s: string): boolean {
  const m = DATE_RE.exec(s);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1) return false;
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1] ?? 0;
  return d <= days;
}

const normNumber = normInvoiceNumber;


/** Whole days from `a` to `b` (both valid YYYY-MM-DD). */
function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00.000Z`) - Date.parse(`${a}T00:00:00.000Z`)) / DAY_MS);
}

/** Person, role and milestone keys compare as NFC, whatever form the vendor's editor wrote (REV-12). */
function nfc(s: string): string {
  return s.normalize('NFC');
}

type Cells = Record<CsvColumn, string>;

function toCells(values: readonly string[]): Cells {
  const out = {} as Cells;
  CSV_COLUMNS.forEach((col, idx) => {
    out[col] = (values[idx] ?? '').trim();
  });
  return out;
}

class FileRefused {
  constructor(readonly warning: ImportWarning) {}
}

function refuse(code: ImportWarning['code'], message: string, row?: number): never {
  throw new FileRefused(row === undefined ? { code, message } : { row, code, message });
}

/** Outcome of reading one numeric cell. */
type NumericCell = { ok: true; value: number } | { ok: false; reason: SkipReason };

function readNumeric(cell: string, parse: (s: string) => number | null, badReason: SkipReason): NumericCell {
  const value = parse(cell);
  if (value === null) return { ok: false, reason: FORMULA_START_RE.test(cell) ? 'FORMULA' : badReason };
  if (value < 0) return { ok: false, reason: 'NEGATIVE' };
  return { ok: true, value };
}

function parseLineNo(s: string): number | null {
  const m = /^(-)?(\d{1,15})$/.exec(s);
  if (!m) return null;
  const n = Number(m[2]);
  if (n === 0) return 0;
  return m[1] === '-' ? -n : n;
}

function skipSummary(skipped: readonly SkippedRow[]): string {
  const counts = new Map<SkipReason, number>();
  for (const s of skipped) counts.set(s.reason, (counts.get(s.reason) ?? 0) + 1);
  const parts = SKIP_ORDER.filter((r) => counts.has(r)).map((r) => `${counts.get(r)} ${r}`);
  const n = skipped.length;
  return `${n} row${n === 1 ? '' : 's'} skipped (${parts.join(', ')}); the rest of the file was imported`;
}

function refusedResult(warning: ImportWarning): ParseCsvResult {
  return { header: null, lines: [], skipped: [], warnings: [warning] };
}

/**
 * Parse an invoice CSV. vendorId and submittedAt come from the adapter, never from the file.
 * See ARCHITECTURE.md section 3 "CSV values" and "Skip reasons", and DECISIONS.md
 * "parse-money-ids" for the row numbering, check order and file-level refusals.
 */
export function parseInvoiceCsv(text: string, opts: ParseCsvOptions): ParseCsvResult {
  try {
    return parseOrRefuse(text, opts);
  } catch (e) {
    if (e instanceof FileRefused) return refusedResult(e.warning);
    throw e;
  }
}

function parseOrRefuse(text: string, opts: ParseCsvOptions): ParseCsvResult {
  const bytes = utf8Length(text);
  if (bytes > opts.maxBytes) {
    refuse('HEADER_MISMATCH', `The file is ${bytes} bytes; the limit is ${opts.maxBytes} bytes.`);
  }
  const body = text.startsWith('﻿') ? text.slice(1) : text;
  const records = readRecords(body);
  const first = records[0];
  if (!first || first.cells.every((c) => c.trim() === '')) {
    refuse('HEADER_MISMATCH', `The file has no column header row; expected: ${CSV_COLUMNS.join(',')}.`, 1);
  }
  const names = first.cells.map((c) => c.trim().toLowerCase());
  if (names.length !== CSV_COLUMNS.length || names.some((nm, idx) => nm !== CSV_COLUMNS[idx])) {
    const semi = first.raw.split(';').map((c) => c.trim().toLowerCase().replace(/^"|"$/g, ''));
    const isSemicolon = semi.length === CSV_COLUMNS.length && semi.every((nm, idx) => nm === CSV_COLUMNS[idx]);
    refuse(
      'HEADER_MISMATCH',
      isSemicolon
        ? 'The file uses ";" as the delimiter; only comma-separated files are accepted (the delimiter is not guessed).'
        : `The column header does not match the template; expected: ${CSV_COLUMNS.join(',')}.`,
      1,
    );
  }

  const vendorNorm = opts.vendorId.trim().toLowerCase();
  let header: InvoiceHeader | null = null;
  const lines: InvoiceLine[] = [];
  const skipped: SkippedRow[] = [];
  const seenLineNos = new Set<number>();
  const occurrences = new Map<string, number>();
  let dataRows = 0;

  for (const rec of records.slice(1)) {
    const skip = (reason: SkipReason): void => {
      skipped.push({ row: rec.row, reason, raw: rec.raw });
    };

    if (rec.cells.every((c) => c.trim() === '')) {
      skip('EMPTY');
      continue;
    }
    dataRows += 1;
    if (dataRows > opts.maxLines) {
      skip('OVER_LIMIT');
      continue;
    }
    // A broken record (unbalanced quote, REV-9) is skipped on its own; the rows it would have
    // swallowed were read as records of their own.
    if (rec.broken || rec.cells.length !== CSV_COLUMNS.length) {
      skip('COLUMNS');
      continue;
    }
    const c = toCells(rec.cells);

    for (const col of ['hours', 'rate', 'amount'] as const) {
      if (DECIMAL_COMMA_RE.test(c[col])) {
        refuse(
          'HEADER_MISMATCH',
          `Row ${rec.row}: "${c[col]}" in ${col} uses a decimal comma; use a decimal point (it is not guessed).`,
          rec.row,
        );
      }
    }
    if (c.vendor !== '' && c.vendor.toLowerCase() !== vendorNorm) {
      refuse('HEADER_MISMATCH', `Row ${rec.row}: the vendor cell "${c.vendor}" does not match the submitting vendor.`, rec.row);
    }

    // Invoice header cells: required on every row; the first complete row fixes the header.
    if (c.invoice_number === '' || c.period_start === '' || c.period_end === '') {
      skip('COLUMNS');
      continue;
    }
    if (header === null) {
      if (FORMULA_START_RE.test(c.invoice_number) || c.invoice_number.length > MAX_INVOICE_NUMBER) {
        refuse('HEADER_MISMATCH', `Row ${rec.row}: "${c.invoice_number}" is not a usable invoice number.`, rec.row);
      }
      if (!isIsoDate(c.period_start) || !isIsoDate(c.period_end)) {
        refuse('HEADER_MISMATCH', `Row ${rec.row}: the period must be two dates written YYYY-MM-DD.`, rec.row);
      }
      if (c.period_start > c.period_end) {
        refuse('HEADER_MISMATCH', `Row ${rec.row}: period_start ${c.period_start} is after period_end ${c.period_end}.`, rec.row);
      }
      // The period is the vendor's own text (REV-3): it may not end after the day the invoice is
      // submitted (work not done yet) nor span more than a quarter.
      const submittedDay = opts.submittedAt.slice(0, 10);
      if (isIsoDate(submittedDay) && c.period_end > submittedDay) {
        refuse('HEADER_MISMATCH', `Row ${rec.row}: the period ends ${c.period_end}, after the invoice was submitted on ${submittedDay}.`, rec.row);
      }
      if (daysBetween(c.period_start, c.period_end) + 1 > MAX_PERIOD_DAYS) {
        refuse('HEADER_MISMATCH', `Row ${rec.row}: the period ${c.period_start}..${c.period_end} is longer than ${MAX_PERIOD_DAYS} days.`, rec.row);
      }
      header = {
        invoiceId: invoiceId(opts.vendorId, c.invoice_number),
        vendorId: opts.vendorId,
        invoiceNumber: c.invoice_number,
        periodStart: c.period_start,
        periodEnd: c.period_end,
        submittedAt: opts.submittedAt,
      };
    } else if (
      normNumber(c.invoice_number) !== normNumber(header.invoiceNumber) ||
      c.period_start !== header.periodStart ||
      c.period_end !== header.periodEnd
    ) {
      refuse(
        'MIXED_HEADER',
        `Row ${rec.row}: invoice ${c.invoice_number} ${c.period_start}..${c.period_end} differs from ` +
          `${header.invoiceNumber} ${header.periodStart}..${header.periodEnd} on the first row; one file holds one invoice.`,
        rec.row,
      );
    }

    // Formula injection: any cell whose first character starts a formula, except a numeric
    // cell that parses as a number ("-5" is a negative amount, reported as NEGATIVE).
    const formula = CSV_COLUMNS.some((col) => {
      if (!FORMULA_START_RE.test(c[col])) return false;
      if (!NUMERIC_COLUMNS.has(col)) return true;
      const parsed = col === 'line_no' ? parseLineNo(c[col]) : col === 'hours' ? parseHoursToMinutes(c[col]) : parseMoneyCents(c[col]);
      return parsed === null;
    });
    if (formula) {
      skip('FORMULA');
      continue;
    }

    const lineNo = parseLineNo(c.line_no);
    if (lineNo === null || lineNo === 0) {
      skip('COLUMNS');
      continue;
    }
    if (lineNo < 0) {
      skip('NEGATIVE');
      continue;
    }

    const kindText = c.kind.toUpperCase();
    if (kindText !== 'TM' && kindText !== 'MILESTONE') {
      skip('COLUMNS');
      continue;
    }
    const kind: LineKind = kindText;
    const required: readonly CsvColumn[] =
      kind === 'TM' ? ['person', 'role', 'ticket', 'hours', 'rate', 'amount'] : ['milestone', 'amount'];
    if (required.some((col) => c[col] === '')) {
      skip('COLUMNS');
      continue;
    }

    let draft: Omit<InvoiceLine, 'id'>;
    if (kind === 'TM') {
      const hours = readNumeric(c.hours, parseHoursToMinutes, 'HOURS');
      if (!hours.ok) {
        skip(hours.reason);
        continue;
      }
      const rate = readNumeric(c.rate, parseMoneyCents, 'RATE');
      if (!rate.ok) {
        skip(rate.reason);
        continue;
      }
      const amount = readNumeric(c.amount, parseMoneyCents, 'AMOUNT');
      if (!amount.ok) {
        skip(amount.reason);
        continue;
      }
      const ticketKey = asciiUpper(c.ticket);
      if (!JIRA_KEY_RE.test(ticketKey)) {
        skip('TICKET_KEY');
        continue;
      }
      let expected: Cents;
      try {
        expected = mulRate(hours.value, cents(rate.value));
      } catch {
        skip('AMOUNT'); // minutes x rate leaves the safe-integer range
        continue;
      }
      if (expected !== amount.value) {
        skip('AMOUNT');
        continue;
      }
      draft = {
        lineNo,
        kind,
        personKey: nfc(c.person),
        role: nfc(c.role),
        ticketKey,
        minutes: hours.value,
        rateCents: cents(rate.value),
        invoicedCents: cents(amount.value),
        description: c.description,
      };
    } else {
      const amount = readNumeric(c.amount, parseMoneyCents, 'AMOUNT');
      if (!amount.ok) {
        skip(amount.reason);
        continue;
      }
      draft = {
        lineNo,
        kind,
        milestoneId: nfc(c.milestone),
        invoicedCents: cents(amount.value),
        description: c.description,
      };
    }

    if (seenLineNos.has(lineNo)) {
      skip('DUPLICATE');
      continue;
    }
    seenLineNos.add(lineNo);

    const identity = [draft.kind, draft.personKey ?? '', draft.ticketKey ?? '', draft.milestoneId ?? ''].join('\u0000');
    const occurrence = occurrences.get(identity) ?? 0;
    occurrences.set(identity, occurrence + 1);
    lines.push({ id: stableLineId(header, draft, occurrence), ...draft });
  }

  const warnings: ImportWarning[] = [];
  if (skipped.length > 0) warnings.push({ code: 'ROWS_SKIPPED', message: skipSummary(skipped) });
  return { header, lines, skipped, warnings };
}

/**
 * Write lines in the template format so that parseInvoiceCsv(serializeInvoiceCsv(h, ls))
 * returns the same header fields and lines (property test "parse(serialize(x)) = x").
 * The vendor column carries `header.vendorId`; lines end with CRLF.
 */
export function serializeInvoiceCsv(header: InvoiceHeader, lines: readonly InvoiceLine[]): string {
  const rows: string[] = [CSV_COLUMNS.join(',')];
  for (const l of lines) {
    const values: Record<CsvColumn, string> = {
      invoice_number: header.invoiceNumber,
      vendor: header.vendorId,
      period_start: header.periodStart,
      period_end: header.periodEnd,
      line_no: String(l.lineNo),
      kind: l.kind,
      person: l.personKey ?? '',
      role: l.role ?? '',
      ticket: l.ticketKey ?? '',
      hours: l.minutes === undefined ? '' : minutesToHours(l.minutes),
      rate: l.rateCents === undefined ? '' : centsToDecimal(l.rateCents),
      amount: centsToDecimal(l.invoicedCents),
      milestone: l.milestoneId ?? '',
      description: l.description,
    };
    rows.push(CSV_COLUMNS.map((col) => csvCell(values[col])).join(','));
  }
  return rows.join('\r\n') + '\r\n';
}

/**
 * One CSV cell for output files: quoted when it contains a comma, quote, CR or LF; a cell
 * starting with '=', '+', '-' or '@' (after any leading whitespace) is prefixed with a
 * single quote (formula injection).
 */
export function csvCell(value: string): string {
  const neutral = FORMULA_START_RE.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(neutral) ? `"${neutral.replace(/"/g, '""')}"` : neutral;
}
