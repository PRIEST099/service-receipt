// "Own data": an invoice CSV generated from real worklogs.
import { JIRA_KEY_RE, MAX_LINES, serializeInvoiceCsv } from './csv';
import { mulRate } from './money';
import type { Cents, InvoiceHeader, InvoiceLine, Period, RealWorklog } from './types';

/** Optional naming for the generated invoice (DECISIONS.md, parse-money-ids). */
export interface WorklogInvoiceOptions {
  /** Defaults to `WL-<start YYYYMMDD>-<end YYYYMMDD>`. The adapter passes a fresh one per generation. */
  invoiceNumber?: string;
  /** Written to the `vendor` column; blank by default, which parseInvoiceCsv does not cross-check. */
  vendor?: string;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const FORMULA_START_RE = /^\s*[=+\-@]/;

/** Default invoice number for a period: 'WL-20261101-20261130'. */
export function defaultWorklogInvoiceNumber(period: Period): string {
  return `WL-${period.start.replace(/-/g, '')}-${period.end.replace(/-/g, '')}`;
}

/** A text cell the parser accepts as-is: non-blank, already trimmed, not a formula start. */
function usableText(s: string): boolean {
  return s !== '' && s === s.trim() && !FORMULA_START_RE.test(s) && !/[\r\n]/.test(s);
}

/**
 * Template-format CSV, one T&M line per (person, ticket, role) with worklogs started in the
 * period, rate from `rates[role]`, amount = mulRate(minutes, rate). Parsing the output with
 * parseInvoiceCsv yields no skipped rows.
 *
 * Worklogs that could not become a parseable line are left out rather than written as rows
 * that would be skipped: a role without a card rate, a ticket that is not a Jira key, a
 * blank or formula-like person or role, and non-positive or non-integer minutes. Lines are
 * ordered by ticket, person, role; at most MAX_LINES (200) lines are written.
 */
export function invoiceFromWorklogs(
  worklogs: RealWorklog[],
  rates: Record<string, Cents>,
  period: Period,
  opts: WorklogInvoiceOptions = {},
): string {
  if (!DATE_RE.test(period.start) || !DATE_RE.test(period.end) || period.start > period.end) {
    throw new RangeError(`invoiceFromWorklogs: invalid period ${period.start}..${period.end}`);
  }
  const invoiceNumber = (opts.invoiceNumber ?? defaultWorklogInvoiceNumber(period)).trim();
  if (!usableText(invoiceNumber)) {
    throw new RangeError(`invoiceFromWorklogs: unusable invoice number "${invoiceNumber}"`);
  }
  const vendor = (opts.vendor ?? '').trim();

  const groups = new Map<string, { ticketKey: string; personKey: string; role: string; minutes: number; rateCents: Cents }>();
  for (const w of worklogs) {
    // IsoInstant is UTC 'YYYY-MM-DDTHH:mm:ss.sssZ', so its first ten characters are the UTC day.
    const day = w.started.slice(0, 10);
    if (day < period.start || day > period.end) continue;
    if (!Number.isSafeInteger(w.minutes) || w.minutes <= 0) continue;
    const ticketKey = w.ticketKey.trim().toUpperCase();
    const personKey = w.personKey.trim();
    const role = w.role.trim();
    if (!JIRA_KEY_RE.test(ticketKey) || !usableText(personKey) || !usableText(role)) continue;
    const rate = Object.prototype.hasOwnProperty.call(rates, role) ? rates[role] : undefined;
    if (rate === undefined || !Number.isSafeInteger(rate) || rate < 0) continue;
    const key = [ticketKey, personKey, role].join('\u0000');
    const g = groups.get(key);
    if (g) g.minutes += w.minutes;
    else groups.set(key, { ticketKey, personKey, role, minutes: w.minutes, rateCents: rate });
  }

  const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  const sorted = [...groups.values()].sort(
    (a, b) => cmp(a.ticketKey, b.ticketKey) || cmp(a.personKey, b.personKey) || cmp(a.role, b.role),
  );

  const lines: InvoiceLine[] = [];
  for (const g of sorted) {
    if (lines.length >= MAX_LINES) break;
    const rateCents = g.rateCents; // validated in the grouping loop above
    let invoicedCents: Cents;
    try {
      invoicedCents = mulRate(g.minutes, rateCents);
    } catch {
      continue; // beyond the 2^53 guard: cannot be billed exactly
    }
    lines.push({
      id: '', // ids are assigned by parseInvoiceCsv
      lineNo: lines.length + 1,
      kind: 'TM',
      personKey: g.personKey,
      role: g.role,
      ticketKey: g.ticketKey,
      minutes: g.minutes,
      rateCents,
      invoicedCents,
      description: `Worklogs on ${g.ticketKey}`,
    });
  }

  const header: InvoiceHeader = {
    invoiceId: '',
    vendorId: vendor,
    invoiceNumber,
    periodStart: period.start,
    periodEnd: period.end,
    submittedAt: '',
  };
  return serializeInvoiceCsv(header, lines);
}
