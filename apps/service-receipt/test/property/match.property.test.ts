// Property: shuffling the lines of an invoice changes only CAP_OVERRUN verdicts.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { matchInvoice } from '../../src/core/match';
import type { InvoiceLine, LedgerEntry, LineResult, RuleContext, TicketEvidence } from '../../src/core/types';
import { ALL_RULES, c, makeCtx, makeLedgerEntry, makeRoster, makeSow, makeTicket } from '../helpers/builders';

const PEOPLE = ['alice', 'bob', 'carol'] as const;
const TICKETS = ['CHK-1', 'CHK-2', 'OPS-3', 'CHK-404'] as const;

const lineSpec = fc.record({
  milestone: fc.boolean(),
  person: fc.constantFrom(...PEOPLE),
  ticket: fc.constantFrom(...TICKETS),
  milestoneId: fc.constantFrom('M1', 'M2'),
  minutes: fc.integer({ min: 0, max: 600 }),
  rate: fc.constantFrom(9_000, 12_000, 15_000),
});

type LineSpec = typeof lineSpec extends fc.Arbitrary<infer T> ? T : never;

function buildLines(specs: LineSpec[]): InvoiceLine[] {
  return specs.map((s, i) => {
    if (s.milestone) {
      return { id: `l${i}`, lineNo: i + 1, kind: 'MILESTONE', milestoneId: s.milestoneId, invoicedCents: c(240_000), description: 'm' };
    }
    const invoiced = Math.floor((s.minutes * s.rate + 30) / 60);
    return {
      id: `l${i}`, lineNo: i + 1, kind: 'TM', personKey: s.person, role: 'dev', ticketKey: s.ticket,
      minutes: s.minutes, rateCents: c(s.rate), invoicedCents: c(invoiced), description: 't',
    };
  });
}

const tickets: Record<string, TicketEvidence> = {
  'CHK-1': makeTicket(),
  'CHK-2': makeTicket({
    key: 'CHK-2',
    footprints: [{ personKey: 'bob', kind: 'comment', at: '2026-11-02T00:00:00.000Z' }],
    worklogs: [{ personKey: 'alice', minutes: 120, started: '2026-11-04T00:00:00.000Z', created: '2026-12-02T00:00:00.000Z' }],
  }),
  'OPS-3': makeTicket({ key: 'OPS-3', projectKey: 'OPS' }),
};
const ledger: LedgerEntry[] = [
  makeLedgerEntry({ periodStart: '2026-10-20', periodEnd: '2026-11-05' }),
  makeLedgerEntry({ lineId: 'old-m2', ticketKey: undefined, personKey: undefined, milestoneId: 'M2', paidCents: c(240_000) }),
];

function ctxFor(cap: number): Omit<RuleContext, 'priorLines'> {
  const { priorLines: _p, ...rest } = makeCtx({
    sow: makeSow({ capCents: c(cap), roster: [makeRoster(), makeRoster({ personKey: 'bob', activeFrom: '2026-12-01' })] }),
    ledger,
    tickets,
    counts: { M1: 7, M2: 1 },
    enabled: new Set(ALL_RULES),
  });
  return rest;
}

const nonCap = (r: LineResult) => r.verdicts.filter((v) => v.rule !== 'CAP_OVERRUN');

describe('property: matchInvoice', () => {
  it('a line shuffle changes only CAP_OVERRUN verdicts', () => {
    fc.assert(
      fc.property(
        fc.array(lineSpec, { minLength: 1, maxLength: 12 }).chain((specs) =>
          fc.tuple(fc.constant(specs), fc.shuffledSubarray(specs.map((_, i) => i), { minLength: specs.length, maxLength: specs.length })),
        ),
        fc.integer({ min: 0, max: 2_000_000 }),
        ([specs, perm], cap) => {
          const lines = buildLines(specs);
          const shuffled = perm.map((i) => lines[i]!);
          const ctx = ctxFor(cap);
          const before = new Map(matchInvoice(lines, ctx).map((r) => [r.lineId, r]));
          const after = new Map(matchInvoice(shuffled, ctx).map((r) => [r.lineId, r]));
          expect(after.size).toBe(before.size);
          for (const [id, r] of before) {
            const s = after.get(id)!;
            expect(nonCap(s)).toEqual(nonCap(r));
            // When neither order has a CAP_OVERRUN objection, the whole result is identical.
            const capObjects = (x: LineResult) => x.verdicts.some((v) => v.rule === 'CAP_OVERRUN' && v.status !== 'SUPPORTED');
            if (!capObjects(r) && !capObjects(s)) {
              expect(s.status).toBe(r.status);
              expect(s.disputedCents).toBe(r.disputedCents);
            }
          }
        },
      ),
      { numRuns: 300 },
    );
  });

  it('status is the worst verdict, disputed stays within [0, invoiced], and NO_FOOTPRINT is never UNSUPPORTED', () => {
    const rank = { SUPPORTED: 0, PARTIAL: 1, UNSUPPORTED: 2 } as const;
    fc.assert(
      fc.property(fc.array(lineSpec, { minLength: 1, maxLength: 12 }), fc.integer({ min: 0, max: 2_000_000 }), (specs, cap) => {
        const lines = buildLines(specs);
        const results = matchInvoice(lines, ctxFor(cap));
        results.forEach((r, i) => {
          const line = lines[i]!;
          expect(r.lineId).toBe(line.id);
          const worst = Math.max(0, ...r.verdicts.map((v) => rank[v.status]));
          expect(rank[r.status]).toBe(worst);
          expect(r.disputedCents).toBeGreaterThanOrEqual(0);
          expect(r.disputedCents).toBeLessThanOrEqual(line.invoicedCents);
          expect(Number.isSafeInteger(r.disputedCents)).toBe(true);
          if (r.status === 'SUPPORTED') expect(r.disputedCents).toBe(0);
          expect(r.verdicts.find((v) => v.rule === 'NO_FOOTPRINT')?.status).not.toBe('UNSUPPORTED');
        });
      }),
      { numRuns: 300 },
    );
  });
});
