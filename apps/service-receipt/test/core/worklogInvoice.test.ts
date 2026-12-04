import { describe, expect, it } from 'vitest';
import { parseInvoiceCsv } from '../../src/core/csv';
import { mulRate } from '../../src/core/money';
import { applyLineEvent, pendingLine } from '../../src/core/lineMachine';
import { matchInvoice } from '../../src/core/match';
import { releaseUndisputed } from '../../src/core/release';
import { defaultEnabledRules } from '../../src/core/rules/index';
import { defaultWorklogInvoiceNumber, invoiceFromWorklogs } from '../../src/core/worklogInvoice';
import type {
  Cents,
  InvoiceHeader,
  InvoiceSnapshot,
  LedgerEntry,
  ParseCsvOptions,
  Period,
  RealWorklog,
  RuleContext,
  TicketEvidence,
} from '../../src/core/types';
import { c, makeRoster, makeSow } from '../helpers/builders';

const PERIOD: Period = { start: '2026-11-01', end: '2026-11-30' };
const RATES: Record<string, Cents> = { dev: c(12_000), qa: c(9_000) };
const OPTS: ParseCsvOptions = { maxLines: 200, maxBytes: 262144, vendorId: 'own', submittedAt: '2026-12-01T00:00:00.000Z' };

function wl(over: Partial<RealWorklog> = {}): RealWorklog {
  return { ticketKey: 'CHK-1', personKey: 'alice', role: 'dev', minutes: 60, started: '2026-11-03T09:00:00.000Z', ...over };
}

describe('worklogInvoice invoiceFromWorklogs', () => {
  it('parseInvoiceCsv(invoiceFromWorklogs(x)) has no skipped rows and matching amounts', () => {
    const worklogs = [
      wl(),
      wl({ minutes: 20, started: '2026-11-04T10:00:00.000Z' }), // same group: 80 min
      wl({ ticketKey: 'chk-2', minutes: 7 }), // lower-case key is upper-cased
      wl({ personKey: 'bob', role: 'qa', minutes: 45 }),
      wl({ ticketKey: 'CHK-1', personKey: 'alice', role: 'qa', minutes: 30 }), // same person+ticket, other role
    ];
    const text = invoiceFromWorklogs(worklogs, RATES, PERIOD);
    const r = parseInvoiceCsv(text, OPTS);
    expect(r.skipped).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.header).toMatchObject({ invoiceNumber: 'WL-20261101-20261130', periodStart: '2026-11-01', periodEnd: '2026-11-30', vendorId: 'own' });
    const got = r.lines.map((l) => [l.lineNo, l.ticketKey, l.personKey, l.role, l.minutes, l.rateCents, l.invoicedCents]);
    expect(got).toEqual([
      [1, 'CHK-1', 'alice', 'dev', 80, 12_000, mulRate(80, c(12_000))],
      [2, 'CHK-1', 'alice', 'qa', 30, 9_000, mulRate(30, c(9_000))],
      [3, 'CHK-1', 'bob', 'qa', 45, 9_000, mulRate(45, c(9_000))],
      [4, 'CHK-2', 'alice', 'dev', 7, 12_000, mulRate(7, c(12_000))],
    ]);
    expect(r.lines.every((l) => l.kind === 'TM')).toBe(true);
    const total = r.lines.reduce((s, l) => s + l.invoicedCents, 0);
    expect(total).toBe(16_000 + 4_500 + 6_750 + 1_400);
  });

  it('keeps only worklogs started inside the period, by UTC day, inclusive at both ends', () => {
    const worklogs = [
      wl({ started: '2026-10-31T23:59:59.999Z', minutes: 1 }),
      wl({ started: '2026-11-01T00:00:00.000Z', minutes: 10 }),
      wl({ started: '2026-11-30T23:59:59.999Z', minutes: 100 }),
      wl({ started: '2026-12-01T00:00:00.000Z', minutes: 1_000 }),
    ];
    const r = parseInvoiceCsv(invoiceFromWorklogs(worklogs, RATES, PERIOD), OPTS);
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0]?.minutes).toBe(110);
  });

  it('leaves out worklogs that could not become a parseable line', () => {
    const worklogs = [
      wl({ role: 'designer' }), // no card rate
      wl({ ticketKey: 'not a key' }),
      wl({ personKey: '  ' }),
      wl({ personKey: '=cmd' }),
      wl({ minutes: 0 }),
      wl({ minutes: -30 }),
      wl({ minutes: 1.5 }),
      wl({ role: 'toString' }), // not an own property of rates
      wl({ ticketKey: 'CHK-9', minutes: 15 }),
    ];
    const r = parseInvoiceCsv(invoiceFromWorklogs(worklogs, RATES, PERIOD), OPTS);
    expect(r.skipped).toEqual([]);
    expect(r.lines.map((l) => [l.ticketKey, l.minutes])).toEqual([['CHK-9', 15]]);
  });

  it('writes the header row only when nothing qualifies', () => {
    const text = invoiceFromWorklogs([], RATES, PERIOD);
    expect(text.trim().split(/\r?\n/)).toHaveLength(1);
    expect(parseInvoiceCsv(text, OPTS)).toEqual({ header: null, lines: [], skipped: [], warnings: [] });
  });

  it('uses a given invoice number and vendor cell', () => {
    const text = invoiceFromWorklogs([wl()], RATES, PERIOD, { invoiceNumber: 'OWN-7', vendor: 'own' });
    const r = parseInvoiceCsv(text, OPTS);
    expect(r.header?.invoiceNumber).toBe('OWN-7');
    expect(r.skipped).toEqual([]);
    // a vendor cell that is not the submitting vendor is refused by the parser
    const other = parseInvoiceCsv(invoiceFromWorklogs([wl()], RATES, PERIOD, { vendor: 'someone' }), OPTS);
    expect(other.warnings[0]?.code).toBe('HEADER_MISMATCH');
  });

  it('two generations with different numbers give different invoice ids but the same line identity fields', () => {
    const a = parseInvoiceCsv(invoiceFromWorklogs([wl()], RATES, PERIOD, { invoiceNumber: 'OWN-1' }), OPTS);
    const b = parseInvoiceCsv(invoiceFromWorklogs([wl()], RATES, PERIOD, { invoiceNumber: 'OWN-2' }), OPTS);
    expect(a.header?.invoiceId).not.toBe(b.header?.invoiceId);
    expect(a.lines[0]?.ticketKey).toBe(b.lines[0]?.ticketKey);
    expect(a.lines[0]?.invoicedCents).toBe(b.lines[0]?.invoicedCents);
  });

  it('is deterministic and independent of worklog order', () => {
    const worklogs = [wl(), wl({ ticketKey: 'CHK-3' }), wl({ personKey: 'bob' }), wl({ ticketKey: 'CHK-2', role: 'qa' })];
    const a = invoiceFromWorklogs(worklogs, RATES, PERIOD);
    const b = invoiceFromWorklogs([...worklogs].reverse(), RATES, PERIOD);
    expect(b).toBe(a);
  });

  it('caps the invoice at 200 lines so the parser skips nothing', () => {
    const worklogs = Array.from({ length: 205 }, (_, i) => wl({ ticketKey: `CHK-${i + 1}` }));
    const r = parseInvoiceCsv(invoiceFromWorklogs(worklogs, RATES, PERIOD), OPTS);
    expect(r.lines).toHaveLength(200);
    expect(r.skipped).toEqual([]);
  });

  it('refuses an invalid period or invoice number', () => {
    expect(() => invoiceFromWorklogs([], RATES, { start: '2026-12-01', end: '2026-11-01' })).toThrow(RangeError);
    expect(() => invoiceFromWorklogs([], RATES, { start: '1/11/2026', end: '2026-11-30' })).toThrow(RangeError);
    expect(() => invoiceFromWorklogs([], RATES, PERIOD, { invoiceNumber: '=x' })).toThrow(RangeError);
    expect(defaultWorklogInvoiceNumber(PERIOD)).toBe('WL-20261101-20261130');
  });
});

// Matrix row "parseInvoiceCsv(invoiceFromWorklogs(x)) matches clean" and the own-data story of
// section 7: an invoice generated from real worklogs passes every rule against those same
// worklogs; once it is released, a second generation with a new number is billed twice.
describe('worklogInvoice own data through the real engine', () => {
  const WORKLOGS: RealWorklog[] = [
    wl(),
    wl({ minutes: 20, started: '2026-11-04T10:00:00.000Z' }),
    wl({ ticketKey: 'chk-2', minutes: 90 }),
    wl({ personKey: 'bob', role: 'qa', minutes: 45, started: '2026-11-30T23:00:00.000Z' }),
  ];

  /** RuleContext built from the same worklogs, as M2's evidence adapter would. */
  function ownCtx(header: InvoiceHeader, ledger: LedgerEntry[]): Omit<RuleContext, 'priorLines'> {
    const tickets: Record<string, TicketEvidence> = {};
    for (const w of WORKLOGS) {
      const key = w.ticketKey.toUpperCase();
      const t = (tickets[key] ??= { key, exists: true, projectKey: 'CHK', reopenedInPeriod: false, footprints: [], worklogs: [] });
      t.footprints.push({ personKey: w.personKey, kind: 'worklog', at: w.started });
      t.worklogs.push({ personKey: w.personKey, minutes: w.minutes, started: w.started, created: w.started });
    }
    return {
      invoice: header,
      sow: makeSow({
        rates: RATES,
        roster: [makeRoster({ personKey: 'alice', role: 'dev' }), makeRoster({ personKey: 'bob', role: 'qa' })],
        milestones: [],
      }),
      ledger,
      tickets,
      counts: {},
      enabled: defaultEnabledRules(false),
    };
  }

  function parseOwn(numberSuffix: string) {
    const text = invoiceFromWorklogs(WORKLOGS, RATES, PERIOD, { invoiceNumber: `${defaultWorklogInvoiceNumber(PERIOD)}${numberSuffix}` });
    const r = parseInvoiceCsv(text, OPTS);
    if (r.header === null) throw new Error(`generated invoice refused: ${JSON.stringify(r.warnings)}`);
    return { header: r.header, lines: r.lines, skipped: r.skipped };
  }

  it('parseInvoiceCsv(invoiceFromWorklogs(x)) matches clean: every line SUPPORTED, nothing disputed', () => {
    const { header, lines, skipped } = parseOwn('-1');
    expect(skipped).toEqual([]);
    expect(lines).toHaveLength(3);
    const results = matchInvoice(lines, ownCtx(header, []));
    expect(results.map((x) => [x.status, x.disputedCents])).toEqual(lines.map(() => ['SUPPORTED', 0]));
    // Every rule that applies to a T&M line answered, so "clean" is a verdict, not silence.
    for (const res of results) expect(res.verdicts.map((v) => v.rule)).toContain('RATE_DRIFT');
  });

  it('releasing the first generation and generating again shows BILLED_TWICE on every line', () => {
    const first = parseOwn('-1');
    const matched = matchInvoice(first.lines, ownCtx(first.header, []));
    const snap: InvoiceSnapshot = {
      header: first.header,
      state: 'IN_REVIEW',
      lines: first.lines.map((l, i) => {
        const r = applyLineEvent(pendingLine(l), { type: 'MATCHED', result: matched[i]! });
        if (!r.ok) throw new Error(r.refusal.message);
        return r.line;
      }),
    };
    const released = releaseUndisputed(snap, 0, '2026-12-02T09:00:00.000Z');
    expect(released.ledger).toHaveLength(3);

    const second = parseOwn('-2');
    expect(second.header.invoiceId).not.toBe(first.header.invoiceId);
    const results = matchInvoice(second.lines, ownCtx(second.header, released.ledger));
    expect(results.map((x) => x.status)).toEqual(['UNSUPPORTED', 'UNSUPPORTED', 'UNSUPPORTED']);
    for (const [i, res] of results.entries()) {
      expect(res.verdicts.find((v) => v.rule === 'BILLED_TWICE')?.status).toBe('UNSUPPORTED');
      expect(res.disputedCents).toBe(second.lines[i]!.invoicedCents);
    }
  });
});
