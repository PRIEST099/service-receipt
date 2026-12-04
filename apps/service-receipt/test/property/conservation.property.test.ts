// Property: money is conserved per line and per invoice under random event sequences; no bucket
// goes negative; SETTLED is absorbing; refusals change nothing.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { applyLineEvent, pendingLine } from '../../src/core/lineMachine';
import { releaseUndisputed } from '../../src/core/release';
import { invoiceTotals, lineInvariantHolds } from '../../src/core/totals';
import type {
  FairPayItem,
  GateDecision,
  InvoiceSnapshot,
  LedgerEntry,
  LineEvent,
  LineRecord,
  VerdictStatus,
} from '../../src/core/types';
import { c, makeLine, makeSnapshot } from '../helpers/builders';

const RUNS = 300;

const ALLOW: GateDecision = { allowed: true, code: null, message: 'ok', blockers: [], gate: 'SHORT_PAY' };
const DENY: GateDecision = { allowed: false, code: 'OPEN_FAIR_PAY', message: 'on hold', blockers: [], gate: 'SHORT_PAY' };

function fp(id: string): FairPayItem {
  return { id, kind: 'MENTIONED_ON_TICKET', source: 'jira', summary: id, evidence: [], state: 'OPEN' };
}

/** A line event in terms of the line it will hit: result amounts scale with `invoiced`. */
type EvSpec =
  | { kind: 'MATCHED' | 'RECHECK'; status: VerdictStatus; disputedPermille: number; wrongLine: boolean }
  | { kind: 'DISMISS_FAIR_PAY'; itemId: string }
  | { kind: 'RELEASE' | 'CONCEDE' | 'CONTEST' | 'UPHOLD' | 'REJECT' | 'ACCEPT_CREDIT' }
  | { kind: 'SHORT_PAY'; allowed: boolean; wrongGate: boolean };

const evSpecArb: fc.Arbitrary<EvSpec> = fc.oneof(
  fc.record({
    kind: fc.constantFrom('MATCHED' as const, 'RECHECK' as const),
    status: fc.constantFrom<VerdictStatus>('SUPPORTED', 'PARTIAL', 'UNSUPPORTED'),
    disputedPermille: fc.integer({ min: 0, max: 1500 }),
    wrongLine: fc.boolean(),
  }),
  fc.record({ kind: fc.constant('DISMISS_FAIR_PAY' as const), itemId: fc.constantFrom('a', 'b', 'unknown') }),
  fc.record({ kind: fc.constantFrom('RELEASE' as const, 'CONCEDE' as const, 'CONTEST' as const, 'UPHOLD' as const, 'REJECT' as const, 'ACCEPT_CREDIT' as const) }),
  fc.record({ kind: fc.constant('SHORT_PAY' as const), allowed: fc.boolean(), wrongGate: fc.boolean() }),
);

function toEvent(spec: EvSpec, line: LineRecord): LineEvent {
  switch (spec.kind) {
    case 'MATCHED':
    case 'RECHECK': {
      // Integer cents only: floor(invoiced * permille / 1000) with integer arithmetic.
      const disputed = spec.status === 'SUPPORTED' ? 0 : Math.floor((line.invoicedCents * spec.disputedPermille) / 1000);
      return {
        type: spec.kind,
        result: {
          lineId: spec.wrongLine ? `${line.id}-other` : line.id,
          status: spec.status,
          disputedCents: c(disputed),
          verdicts: [],
        },
      };
    }
    case 'DISMISS_FAIR_PAY':
      return { type: 'DISMISS_FAIR_PAY', itemId: spec.itemId };
    case 'SHORT_PAY':
      // wrongGate: an allowed decision of the RELEASE gate, which must never authorise a short-pay (REV-8).
      return { type: 'SHORT_PAY', gate: spec.wrongGate ? { ...ALLOW, gate: 'RELEASE' } : spec.allowed ? ALLOW : DENY };
    default:
      return { type: spec.kind };
  }
}

/** D-012: the caller attaches Fair-Pay items to lines that are FLAGGED after MATCHED or RECHECK. */
function attachFairPay(before: LineRecord, ev: LineEvent, after: LineRecord): LineRecord {
  if ((ev.type === 'MATCHED' || ev.type === 'RECHECK') && after.state === 'FLAGGED' && before.fairPay.length === 0) {
    return { ...after, fairPay: [fp('a'), fp('b')] };
  }
  return after;
}

/** Applies one event and checks every per-step property. Returns the next line. */
function step(line: LineRecord, spec: EvSpec): LineRecord {
  const ev = toEvent(spec, line);
  const frozen = structuredClone(line);
  const r = applyLineEvent(line, ev);
  expect(line).toEqual(frozen); // input never mutated
  if (line.state === 'SETTLED') expect(r.ok).toBe(false); // SETTLED is absorbing
  if (!r.ok) return line; // a refusal changes nothing
  const next = attachFairPay(line, ev, r.line);
  expect(lineInvariantHolds(next)).toBe(true);
  for (const b of [next.releasedCents, next.heldCents, next.disputedCents, next.creditedCents]) {
    expect(Number.isSafeInteger(b)).toBe(true);
    expect(b).toBeGreaterThanOrEqual(0);
  }
  expect(next.invoicedCents).toBe(line.invoicedCents);
  // released and credited money never comes back
  expect(next.releasedCents).toBeGreaterThanOrEqual(line.releasedCents);
  expect(next.creditedCents).toBeGreaterThanOrEqual(line.creditedCents);
  // only a SHORT_PAY with a passing gate or ACCEPT_CREDIT credits money
  if (next.creditedCents > line.creditedCents) expect(['SHORT_PAY', 'ACCEPT_CREDIT']).toContain(ev.type);
  if (ev.type === 'SHORT_PAY') expect(ev.gate.allowed && ev.gate.gate === 'SHORT_PAY').toBe(true);
  // No SETTLED line carries an OPEN contest: every contest stays answerable (REV-1).
  expect(next.state === 'SETTLED' && next.contest?.state === 'OPEN').toBe(false);
  return next;
}

describe('property: conservation per line', () => {
  it('released + held + credited = invoiced, 0 <= disputed <= held, after every event', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 10_000_000 }), fc.array(evSpecArb, { maxLength: 40 }), (invoiced, specs) => {
        let line = pendingLine(makeLine({ invoicedCents: c(invoiced) }));
        expect(lineInvariantHolds(line)).toBe(true);
        for (const s of specs) line = step(line, s);
      }),
      { numRuns: RUNS },
    );
  });

  it('SETTLED is absorbing: once settled, no event changes the line', () => {
    let reachedSettled = 0;
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 1_000_000 }), fc.array(evSpecArb, { maxLength: 40 }), (invoiced, specs) => {
        let line = pendingLine(makeLine({ invoicedCents: c(invoiced) }));
        let settled: LineRecord | null = null;
        for (const s of specs) {
          line = step(line, s);
          if (settled) expect(line).toEqual(settled);
          else if (line.state === 'SETTLED') {
            settled = structuredClone(line);
            reachedSettled++;
          }
        }
      }),
      { numRuns: RUNS },
    );
    expect(reachedSettled).toBeGreaterThan(0); // the property is not vacuous
  });
});

type InvStep = { kind: 'line'; index: number; spec: EvSpec } | { kind: 'releaseAll' };

const invStepArb: fc.Arbitrary<InvStep> = fc.oneof(
  { weight: 5, arbitrary: fc.record({ kind: fc.constant('line' as const), index: fc.nat(), spec: evSpecArb }) },
  { weight: 1, arbitrary: fc.constant({ kind: 'releaseAll' as const }) },
);

describe('property: conservation per invoice', () => {
  it('invoice totals conserve money; ledger rows add up to released; no negative bucket', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 0, max: 5_000_000 }), { minLength: 1, maxLength: 8 }),
        fc.array(invStepArb, { maxLength: 60 }),
        (amounts, steps) => {
          const lines = amounts.map((a, i) => pendingLine(makeLine({ id: `l${i}`, lineNo: i + 1, invoicedCents: c(a) })));
          let snap: InvoiceSnapshot = makeSnapshot({ lines });
          const invoiced = amounts.reduce((x, y) => x + y, 0);
          const ledger: LedgerEntry[] = [];
          // Money released by a single-line RELEASE event (no ledger row: that is releaseUndisputed's job).
          const direct = new Map<string, number>();
          let seq = 0;
          for (const s of steps) {
            if (s.kind === 'releaseAll') {
              const r = releaseUndisputed(snap, seq, '2026-12-03T10:00:00.000Z');
              if (r.release.lineIds.length > 0) seq++;
              ledger.push(...r.ledger);
              snap = { ...snap, lines: r.lines };
            } else {
              const i = s.index % snap.lines.length;
              const prev = snap.lines[i]!;
              const next = step(prev, s.spec);
              direct.set(prev.id, (direct.get(prev.id) ?? 0) + (next.releasedCents - prev.releasedCents));
              snap = { ...snap, lines: snap.lines.map((l, j) => (j === i ? next : l)) };
            }
            const t = invoiceTotals(snap);
            expect(t.invoicedCents).toBe(invoiced);
            expect(t.releasedCents + t.heldCents + t.creditedCents).toBe(invoiced);
            expect(t.disputedCents).toBeLessThanOrEqual(t.heldCents);
            for (const v of Object.values(t)) expect(v).toBeGreaterThanOrEqual(0);
            for (const l of snap.lines) expect(lineInvariantHolds(l)).toBe(true);
          }
          // Every cent released by releaseUndisputed went out through exactly one ledger row.
          for (const l of snap.lines) {
            const paid = ledger.filter((e) => e.lineId === l.id).reduce((x, e) => x + e.paidCents, 0);
            expect(paid + (direct.get(l.id) ?? 0)).toBe(l.releasedCents);
          }
          for (const e of ledger) expect(e.paidCents).toBeGreaterThan(0);
        },
      ),
      { numRuns: RUNS },
    );
  });
});
