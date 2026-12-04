import { describe, expect, it } from 'vitest';
import { matchInvoice, worstStatus } from '../../src/core/match';
import type { RuleContext, RuleId } from '../../src/core/types';
import { ALL_RULES, c, makeCtx, makeLedgerEntry, makeLine, makeMilestoneLine, makeSow, makeTicket } from '../helpers/builders';

const base = (over: Partial<RuleContext> = {}): Omit<RuleContext, 'priorLines'> => {
  const { priorLines: _ignored, ...rest } = makeCtx(over);
  return rest;
};

describe('matchInvoice', () => {
  it('a clean line is SUPPORTED with nothing disputed, and every applicable rule leaves a verdict', () => {
    const [r] = matchInvoice([makeLine()], base());
    expect(r?.lineId).toBe('line-1');
    expect(r?.status).toBe('SUPPORTED');
    expect(r?.disputedCents).toBe(0);
    expect(r?.verdicts.map((v) => v.rule).sort()).toEqual(
      ['BILLED_TWICE', 'CAP_OVERRUN', 'LATE_EVIDENCE', 'NOT_ON_ROSTER', 'NO_FOOTPRINT', 'OUT_OF_SCOPE', 'RATE_DRIFT', 'ACCEPTED_BEFORE_PERIOD'].sort(),
    );
    expect(r?.verdicts.every((v) => v.status === 'SUPPORTED')).toBe(true);
  });

  it('worst status wins: PARTIAL plus UNSUPPORTED is UNSUPPORTED', () => {
    // Billed at $150 against a $120 card (PARTIAL) on a ticket outside the SOW (UNSUPPORTED).
    const ctx = base({ tickets: { 'OPS-1': makeTicket({ key: 'OPS-1', projectKey: 'OPS' }) } });
    const [r] = matchInvoice([makeLine({ ticketKey: 'OPS-1', rateCents: c(15_000), invoicedCents: c(120_000) })], ctx);
    const statuses = Object.fromEntries(r!.verdicts.map((v) => [v.rule, v.status]));
    expect(statuses.RATE_DRIFT).toBe('PARTIAL');
    expect(statuses.OUT_OF_SCOPE).toBe('UNSUPPORTED');
    expect(r?.status).toBe('UNSUPPORTED');
  });

  it('disputed is capped at invoiced when the amounts at issue add up to more', () => {
    const ctx = base({ tickets: { 'OPS-1': makeTicket({ key: 'OPS-1', projectKey: 'OPS' }) } });
    const [r] = matchInvoice([makeLine({ ticketKey: 'OPS-1', rateCents: c(15_000), invoicedCents: c(120_000) })], ctx);
    const sum = r!.verdicts.filter((v) => v.status !== 'SUPPORTED').reduce((s, v) => s + v.atIssueCents, 0);
    expect(sum).toBe(144_000);
    expect(r?.disputedCents).toBe(120_000);
  });

  it('disputed is the sum of non-SUPPORTED amounts when below invoiced', () => {
    // RATE_DRIFT 24,000 plus LATE_EVIDENCE on 4 late hours at $150 = 60,000.
    const worklogs = [
      { personKey: 'alice', minutes: 240, started: '2026-11-03T09:00:00.000Z', created: '2026-11-03T17:00:00.000Z' },
      { personKey: 'alice', minutes: 240, started: '2026-11-04T09:00:00.000Z', created: '2026-12-02T00:00:00.000Z' },
    ];
    const [r] = matchInvoice([makeLine({ rateCents: c(15_000), invoicedCents: c(120_000) })], base({ tickets: { 'CHK-1': makeTicket({ worklogs }) } }));
    expect(r?.status).toBe('PARTIAL');
    expect(r?.disputedCents).toBe(84_000);
  });

  it('no footprint is never UNSUPPORTED: a line whose only problem is no footprint is PARTIAL', () => {
    const [r] = matchInvoice([makeLine()], base({ tickets: { 'CHK-1': makeTicket({ footprints: [], worklogs: [] }) } }));
    expect(r?.status).toBe('PARTIAL');
    expect(r?.verdicts.find((v) => v.rule === 'NO_FOOTPRINT')?.status).toBe('PARTIAL');
    expect(r?.verdicts.filter((v) => v.status !== 'SUPPORTED').map((v) => v.rule)).toEqual(['NO_FOOTPRINT']);
    expect(r?.disputedCents).toBe(96_000);
  });

  it('passes the preceding lines in the given order as priorLines (cap crossing)', () => {
    const ctx = base({
      sow: makeSow({ capCents: c(150_000) }),
      tickets: { 'CHK-1': makeTicket(), 'CHK-2': makeTicket({ key: 'CHK-2' }) },
    });
    const a = makeLine({ id: 'a', lineNo: 1, ticketKey: 'CHK-1' });
    const b = makeLine({ id: 'b', lineNo: 2, ticketKey: 'CHK-2' });
    const cap = (rs: ReturnType<typeof matchInvoice>) => rs.map((r) => r.verdicts.find((v) => v.rule === 'CAP_OVERRUN'));
    // 96,000 then 96,000 against 150,000: whichever comes second crosses with 42,000 over.
    for (const [order, second] of [[[a, b], 1], [[b, a], 1]] as const) {
      const rs = matchInvoice([...order], ctx);
      expect(cap(rs).map((v) => v?.status)).toEqual(['SUPPORTED', 'PARTIAL']);
      expect(cap(rs)[second]?.atIssueCents).toBe(42_000);
      expect(rs[second]?.status).toBe('PARTIAL');
    }
  });

  it('billedTwice flags the higher lineNo whatever the order lines are matched in', () => {
    const l3 = makeLine({ id: 'l3', lineNo: 3 });
    const l5 = makeLine({ id: 'l5', lineNo: 5 });
    for (const order of [[l3, l5], [l5, l3]]) {
      const byId = Object.fromEntries(matchInvoice(order, base()).map((r) => [r.lineId, r]));
      expect(byId.l5?.verdicts.find((v) => v.rule === 'BILLED_TWICE')?.status).toBe('UNSUPPORTED');
      expect(byId.l3?.verdicts.find((v) => v.rule === 'BILLED_TWICE')?.status).toBe('SUPPORTED');
    }
  });

  it('returns one result per line in input order, and disabled rules leave no verdicts', () => {
    const lines = [makeMilestoneLine({ id: 'm' }), makeLine({ id: 't', lineNo: 9 })];
    const rs = matchInvoice(lines, base({ counts: { M1: 99 }, enabled: new Set<RuleId>() }));
    expect(rs.map((r) => r.lineId)).toEqual(['m', 't']);
    for (const r of rs) {
      expect(r.verdicts).toEqual([]);
      expect(r.status).toBe('SUPPORTED');
      expect(r.disputedCents).toBe(0);
    }
  });

  it('a milestone line that fails acceptance and was paid before is UNSUPPORTED, disputed at the fee', () => {
    const paid = makeLedgerEntry({ lineId: 'old-m1', ticketKey: undefined, personKey: undefined, milestoneId: 'M1', paidCents: c(240_000) });
    const [r] = matchInvoice([makeMilestoneLine()], base({ counts: { M1: 8 }, ledger: [paid], enabled: new Set(ALL_RULES) }));
    expect(r?.status).toBe('UNSUPPORTED');
    expect(r?.disputedCents).toBe(240_000);
  });

  it('an empty invoice gives no results', () => {
    expect(matchInvoice([], base())).toEqual([]);
  });
});

describe('worstStatus', () => {
  it('orders SUPPORTED < PARTIAL < UNSUPPORTED and is SUPPORTED for no verdicts', () => {
    const v = (status: 'SUPPORTED' | 'PARTIAL' | 'UNSUPPORTED') => ({ rule: 'RATE_DRIFT' as const, status, atIssueCents: c(0), message: '', evidence: [] });
    expect(worstStatus([])).toBe('SUPPORTED');
    expect(worstStatus([v('PARTIAL'), v('SUPPORTED')])).toBe('PARTIAL');
    expect(worstStatus([v('UNSUPPORTED'), v('PARTIAL')])).toBe('UNSUPPORTED');
  });
});
