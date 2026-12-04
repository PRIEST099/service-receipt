// Adversarial: rules and matching. Each failing test here is a finding of the M1 review.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseInvoiceCsv } from '../../src/core/csv';
import { matchInvoice } from '../../src/core/match';
import { mulRate } from '../../src/core/money';
import type { InvoiceLine, RuleContext } from '../../src/core/types';
import { c, makeCtx, makeLine, makeMilestone, makeMilestoneLine, makeRoster, makeSow, makeTicket } from '../helpers/builders';
import { OPTS, csv, row } from './helpers';

const ctxNoPrior = (over: Partial<RuleContext> = {}): Omit<RuleContext, 'priorLines'> => {
  const { priorLines: _p, ...rest } = makeCtx(over);
  return rest;
};

describe('A1 milestone billed above its SOW fee', () => {
  it('a milestone line invoiced at 10x the SOW fee is not paid in full once acceptance is met', () => {
    // SOW: milestone M1, fee $2,400, accepted when count <= 5. Count = 3 (met).
    const sow = makeSow({ milestones: [makeMilestone({ feeCents: c(240_000) })] });
    const line = makeMilestoneLine({ invoicedCents: c(2_400_000) }); // vendor bills $24,000
    const [r] = matchInvoice([line], ctxNoPrior({ sow, counts: { M1: 3 } }));
    // Currently: status SUPPORTED, disputedCents 0 -> $24,000 released for a $2,400 milestone.
    expect(r!.status).not.toBe('SUPPORTED');
    expect(r!.disputedCents).toBeGreaterThanOrEqual(2_400_000 - 240_000);
  });

  it('is reachable from a vendor CSV (milestone amount is free text, fee never compared)', () => {
    const parsed = parseInvoiceCsv(
      csv(row({ kind: 'MILESTONE', person: '', role: '', ticket: '', hours: '', rate: '', amount: '24000.00', milestone: 'M1' })),
      OPTS,
    );
    expect(parsed.skipped).toEqual([]);
    const [r] = matchInvoice(parsed.lines, ctxNoPrior({ invoice: parsed.header!, counts: { M1: 3 } }));
    expect(r!.status).not.toBe('SUPPORTED');
  });
});

describe('A2 role upgrade: rostered person billed at a dearer card role', () => {
  it('alice (roster role dev, $120/h) billed as lead at $200/h is flagged', () => {
    const sow = makeSow({ rates: { dev: c(12_000), lead: c(20_000) }, roster: [makeRoster({ role: 'dev' })] });
    const line = makeLine({ role: 'lead', rateCents: c(20_000), invoicedCents: c(mulRate(480, c(20_000))) });
    const [r] = matchInvoice([line], ctxNoPrior({ sow }));
    // Currently SUPPORTED: rateDrift checks the billed role's card, notOnRoster checks only the person.
    expect(r!.status).not.toBe('SUPPORTED');
    expect(r!.disputedCents).toBe(mulRate(480, c(20_000)) - mulRate(480, c(12_000))); // $640
  });
});

describe('A3 role names that are Object.prototype keys crash the matcher', () => {
  for (const role of ['constructor', '__proto__', 'toString', 'valueOf', 'hasOwnProperty']) {
    it(`role "${role}" from a vendor CSV gives RATE_DRIFT, not a thrown RangeError`, () => {
      const parsed = parseInvoiceCsv(csv(row({ role })), OPTS);
      expect(parsed.lines).toHaveLength(1); // the parser accepts it
      const run = () => matchInvoice(parsed.lines, ctxNoPrior({ invoice: parsed.header! }));
      expect(run).not.toThrow();
      const r = run()[0]!;
      // alice's roster role is dev at $120/h, billed $120/h: unknown role should fall back to the roster
      // role (RMF-5) or put the line at issue; either way the match must complete.
      expect(r.verdicts.find((v) => v.rule === 'RATE_DRIFT')).toBeDefined();
    });
  }

  it('property: matchInvoice never throws for any role string the parser accepts', () => {
    const protoKeys = Object.getOwnPropertyNames(Object.prototype);
    fc.assert(
      fc.property(fc.oneof(fc.constantFrom(...protoKeys), fc.string({ minLength: 1, maxLength: 12 })), (raw) => {
        const role = raw.replace(/[",\r\n]/g, 'x');
        const parsed = parseInvoiceCsv(csv(row({ role })), OPTS);
        if (parsed.lines.length !== 1) return; // skipped by the parser (e.g. FORMULA): fine
        expect(() => matchInvoice(parsed.lines, ctxNoPrior({ invoice: parsed.header! }))).not.toThrow();
      }),
      { numRuns: 300 },
    );
  });
});

describe('A4 NO_FOOTPRINT laundered by evidence created after submission', () => {
  // leo bills 12 h on CHK-9; the ticket has no footprint by leo at submission -> NO_FOOTPRINT, full amount.
  const sow = makeSow({ roster: [makeRoster({ personKey: 'leo' })] });
  const line: InvoiceLine = makeLine({ personKey: 'leo', ticketKey: 'CHK-9', minutes: 720, invoicedCents: c(144_000) });
  const bare = makeTicket({ key: 'CHK-9', footprints: [], worklogs: [] });

  it('baseline: flagged at submission', () => {
    const [r] = matchInvoice([line], ctxNoPrior({ sow, tickets: { 'CHK-9': bare } }));
    expect(r!.status).toBe('PARTIAL');
    expect(r!.disputedCents).toBe(144_000);
  });

  it('a comment by leo made after the invoice was submitted does not clear the flag on recheck', () => {
    const later = { ...bare, footprints: [{ personKey: 'leo', kind: 'comment' as const, at: '2026-12-02T10:00:00.000Z' }] };
    const [r] = matchInvoice([line], ctxNoPrior({ sow, tickets: { 'CHK-9': later } }));
    // Currently SUPPORTED with 0 at issue: the whole $1,440 becomes releasable.
    expect(r!.disputedCents).toBe(144_000);
  });

  it('a 1-minute worklog started and created after submission does not clear the flag', () => {
    const later = {
      ...bare,
      worklogs: [{ personKey: 'leo', minutes: 1, started: '2026-12-02T10:00:00.000Z', created: '2026-12-02T10:00:00.000Z' }],
    };
    const [r] = matchInvoice([line], ctxNoPrior({ sow, tickets: { 'CHK-9': later } }));
    // started outside the period, so LATE_EVIDENCE ignores it, but NO_FOOTPRINT counts it: line passes.
    expect(r!.disputedCents).toBe(144_000);
  });

  it('a 1-minute late worklog inside the period reduces the dispute from $1,440 to about $2', () => {
    const later = {
      ...bare,
      worklogs: [{ personKey: 'leo', minutes: 1, started: '2026-11-15T10:00:00.000Z', created: '2026-12-02T10:00:00.000Z' }],
    };
    const [r] = matchInvoice([line], ctxNoPrior({ sow, tickets: { 'CHK-9': later } }));
    expect(r!.disputedCents).toBe(144_000);
  });
});
