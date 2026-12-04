import { describe, expect, it } from 'vitest';
import { CONTEST_OPENED_AT_UNSET, applyLineEvent, applyLineEventAt, pendingLine } from '../../src/core/lineMachine';
import { lineInvariantHolds } from '../../src/core/totals';
import type {
  FairPayItem,
  GateDecision,
  LineEvent,
  LineEventType,
  LineRecord,
  LineResult,
  LineState,
  Verdict,
  VerdictStatus,
} from '../../src/core/types';
import { c, makeLine, makeLineRecord } from '../helpers/builders';

// ---- local builders -------------------------------------------------------------------------

const INVOICED = 100_000; // $1,000.00

function fp(id: string, state: FairPayItem['state'] = 'OPEN'): FairPayItem {
  return { id, kind: 'COMMENTED_ON_SIBLING', source: 'jira', summary: `item ${id}`, evidence: [], state };
}

function verdict(status: VerdictStatus, atIssue: number): Verdict {
  return { rule: 'NO_FOOTPRINT', status, atIssueCents: c(atIssue), message: 'm', evidence: [] };
}

function result(status: VerdictStatus, disputed: number, lineId = 'line-1'): LineResult {
  return {
    lineId,
    status,
    disputedCents: c(disputed),
    verdicts: status === 'SUPPORTED' ? [] : [verdict(status, disputed)],
  };
}

// Decisions name their gate as evaluateGate's do (REV-8).
const ALLOWED: GateDecision = { allowed: true, code: null, message: 'Short-pay can go ahead.', blockers: [], gate: 'SHORT_PAY' };
const REFUSED: GateDecision = {
  allowed: false,
  code: 'BUYER_ARREARS',
  message: 'Short-pay is on hold: the contest on invoice INV-10 line 12 has no answer.',
  blockers: [],
  gate: 'SHORT_PAY',
};

/** A representative line in each state, invoiced $1,000, with held > disputed > 0 where it can. */
function inState(state: LineState): LineRecord {
  const base = { invoicedCents: c(INVOICED) };
  switch (state) {
    case 'PENDING':
      return pendingLine(makeLine(base));
    case 'CLEAN':
      return makeLineRecord({ ...base, state: 'CLEAN' });
    case 'FLAGGED':
      return makeLineRecord({ ...base, state: 'FLAGGED', disputedCents: c(40_000), fairPay: [fp('a'), fp('b', 'DISMISSED')] });
    case 'CONTESTED':
      return makeLineRecord({
        ...base,
        state: 'CONTESTED',
        disputedCents: c(40_000),
        fairPay: [fp('a')],
        contest: { state: 'OPEN', openedAt: '2026-12-02T10:00:00.000Z' },
      });
    case 'REJECTED':
      return makeLineRecord({
        ...base,
        state: 'REJECTED',
        disputedCents: c(40_000),
        fairPay: [fp('a')],
        contest: { state: 'REJECTED', openedAt: '2026-12-02T10:00:00.000Z' },
      });
    case 'SETTLED':
      return makeLineRecord({
        ...base,
        state: 'SETTLED',
        releasedCents: c(60_000),
        heldCents: c(0),
        creditedCents: c(40_000),
      });
  }
}

const ALL_STATES: readonly LineState[] = ['PENDING', 'CLEAN', 'FLAGGED', 'CONTESTED', 'REJECTED', 'SETTLED'];

/** One event of each type, shaped so it would succeed from a legal state. */
const EVENTS: Record<LineEventType, LineEvent> = {
  MATCHED: { type: 'MATCHED', result: result('PARTIAL', 40_000) },
  RECHECK: { type: 'RECHECK', result: result('SUPPORTED', 0) },
  DISMISS_FAIR_PAY: { type: 'DISMISS_FAIR_PAY', itemId: 'a' },
  RELEASE: { type: 'RELEASE' },
  CONCEDE: { type: 'CONCEDE' },
  CONTEST: { type: 'CONTEST' },
  UPHOLD: { type: 'UPHOLD' },
  REJECT: { type: 'REJECT' },
  ACCEPT_CREDIT: { type: 'ACCEPT_CREDIT' },
  SHORT_PAY: { type: 'SHORT_PAY', gate: ALLOWED },
};

/** The architecture's "From" column for each event. */
const LEGAL_FROM: Record<LineEventType, readonly LineState[]> = {
  MATCHED: ['PENDING'],
  RECHECK: ['FLAGGED', 'CONTESTED', 'REJECTED'],
  DISMISS_FAIR_PAY: ['FLAGGED', 'REJECTED'],
  RELEASE: ['CLEAN', 'FLAGGED', 'CONTESTED', 'REJECTED'],
  CONCEDE: ['FLAGGED', 'CONTESTED', 'REJECTED'],
  CONTEST: ['FLAGGED'],
  UPHOLD: ['CONTESTED'],
  REJECT: ['CONTESTED'],
  ACCEPT_CREDIT: ['FLAGGED', 'REJECTED'],
  SHORT_PAY: ['FLAGGED', 'REJECTED'],
};

function okLine(line: LineRecord, ev: LineEvent): LineRecord {
  const r = applyLineEvent(line, ev);
  if (!r.ok) throw new Error(`expected ${ev.type} to succeed from ${line.state}: ${r.refusal.message}`);
  expect(lineInvariantHolds(r.line)).toBe(true);
  return r.line;
}

function money(l: LineRecord) {
  return {
    released: l.releasedCents as number,
    held: l.heldCents as number,
    disputed: l.disputedCents as number,
    credited: l.creditedCents as number,
  };
}

// ---- tests ----------------------------------------------------------------------------------

describe('pendingLine', () => {
  it('holds the whole invoiced amount with every other bucket at zero (D-005)', () => {
    const l = pendingLine(makeLine({ invoicedCents: c(12_345) }));
    expect(l.state).toBe('PENDING');
    expect(money(l)).toEqual({ released: 0, held: 12_345, disputed: 0, credited: 0 });
    expect(l.verdicts).toEqual([]);
    expect(l.fairPay).toEqual([]);
    expect(l.contest).toBeUndefined();
    expect(lineInvariantHolds(l)).toBe(true);
  });

  it('keeps every invoice-line field', () => {
    const src = makeLine({ id: 'x', lineNo: 7, ticketKey: 'CHK-9', description: 'd' });
    const l = pendingLine(src);
    expect(l).toMatchObject(src);
  });
});

describe('MATCHED (PENDING -> CLEAN or FLAGGED)', () => {
  it('SUPPORTED result makes the line CLEAN with nothing disputed', () => {
    const l = okLine(inState('PENDING'), { type: 'MATCHED', result: result('SUPPORTED', 0) });
    expect(l.state).toBe('CLEAN');
    expect(money(l)).toEqual({ released: 0, held: INVOICED, disputed: 0, credited: 0 });
  });

  it('PARTIAL result makes the line FLAGGED with the amount at issue disputed', () => {
    const l = okLine(inState('PENDING'), { type: 'MATCHED', result: result('PARTIAL', 25_000) });
    expect(l.state).toBe('FLAGGED');
    expect(money(l)).toEqual({ released: 0, held: INVOICED, disputed: 25_000, credited: 0 });
    expect(l.verdicts).toHaveLength(1);
    expect(l.verdicts[0]!.status).toBe('PARTIAL');
  });

  it('UNSUPPORTED result makes the line FLAGGED; disputed is capped at held', () => {
    const l = okLine(inState('PENDING'), { type: 'MATCHED', result: result('UNSUPPORTED', INVOICED * 3) });
    expect(l.state).toBe('FLAGGED');
    expect(l.disputedCents).toBe(INVOICED);
  });

  it('refuses a result computed for another line', () => {
    const r = applyLineEvent(inState('PENDING'), { type: 'MATCHED', result: result('SUPPORTED', 0, 'other') });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.refusal.code).toBe('ILLEGAL_TRANSITION');
  });
});

describe('RELEASE (any matched state with held > disputed; SETTLED when held reaches 0)', () => {
  it('CLEAN line releases everything held and becomes SETTLED', () => {
    const l = okLine(inState('CLEAN'), { type: 'RELEASE' });
    expect(l.state).toBe('SETTLED');
    expect(money(l)).toEqual({ released: INVOICED, held: 0, disputed: 0, credited: 0 });
  });

  it.each(['FLAGGED', 'CONTESTED', 'REJECTED'] as const)('%s line releases only the undisputed part and keeps its state', (s) => {
    const l = okLine(inState(s), { type: 'RELEASE' });
    expect(l.state).toBe(s);
    expect(money(l)).toEqual({ released: 60_000, held: 40_000, disputed: 40_000, credited: 0 });
  });

  it('refuses NOTHING_TO_RELEASE when everything held is disputed', () => {
    const line = makeLineRecord({ state: 'FLAGGED', disputedCents: c(96_000) });
    const r = applyLineEvent(line, { type: 'RELEASE' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.refusal.code).toBe('NOTHING_TO_RELEASE');
  });

  it('refuses NOTHING_TO_RELEASE a second time on a partly released line', () => {
    const once = okLine(inState('FLAGGED'), { type: 'RELEASE' });
    const r = applyLineEvent(once, { type: 'RELEASE' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.refusal.code).toBe('NOTHING_TO_RELEASE');
  });

  it('a FLAGGED line whose disputed amount is 0 releases fully and settles', () => {
    const l = okLine(makeLineRecord({ state: 'FLAGGED', disputedCents: c(0) }), { type: 'RELEASE' });
    expect(l.state).toBe('SETTLED');
    expect(l.heldCents).toBe(0);
  });
});

describe('RECHECK (FLAGGED, CONTESTED, REJECTED)', () => {
  it.each(['FLAGGED', 'CONTESTED', 'REJECTED'] as const)('%s -> CLEAN when the line now passes; disputed = 0', (s) => {
    const l = okLine(inState(s), { type: 'RECHECK', result: result('SUPPORTED', 0) });
    expect(l.state).toBe('CLEAN');
    expect(l.disputedCents).toBe(0);
    expect(l.heldCents).toBe(INVOICED);
    expect(l.verdicts).toEqual([]);
  });

  it('an open contest closes as UPHELD when the line now passes, keeping openedAt', () => {
    const l = okLine(inState('CONTESTED'), { type: 'RECHECK', result: result('SUPPORTED', 0) });
    expect(l.contest).toEqual({ state: 'UPHELD', openedAt: '2026-12-02T10:00:00.000Z' });
  });

  it('a rejected contest stays REJECTED when the line passes a recheck', () => {
    const l = okLine(inState('REJECTED'), { type: 'RECHECK', result: result('SUPPORTED', 0) });
    expect(l.contest?.state).toBe('REJECTED');
  });

  it.each(['FLAGGED', 'CONTESTED', 'REJECTED'] as const)('%s stays when the line still fails; disputed = min(held, at issue)', (s) => {
    const l = okLine(inState(s), { type: 'RECHECK', result: result('PARTIAL', 70_000) });
    expect(l.state).toBe(s);
    expect(l.disputedCents).toBe(70_000);
    expect(l.verdicts[0]!.atIssueCents).toBe(70_000);
  });

  it('a verdict found after the undisputed part was released moves no released money (no clawback)', () => {
    const released = okLine(inState('FLAGGED'), { type: 'RELEASE' }); // released 600, held 400
    const l = okLine(released, { type: 'RECHECK', result: result('UNSUPPORTED', INVOICED) });
    expect(money(l)).toEqual({ released: 60_000, held: 40_000, disputed: 40_000, credited: 0 });
    expect(l.verdicts[0]!.status).toBe('UNSUPPORTED');
  });

  it('a recheck can shrink the dispute, making part of the line payable', () => {
    const l = okLine(inState('FLAGGED'), { type: 'RECHECK', result: result('PARTIAL', 10_000) });
    expect(l.disputedCents).toBe(10_000);
    const paid = okLine(l, { type: 'RELEASE' });
    expect(money(paid)).toEqual({ released: 90_000, held: 10_000, disputed: 10_000, credited: 0 });
  });

  it('refuses a result computed for another line', () => {
    const r = applyLineEvent(inState('FLAGGED'), { type: 'RECHECK', result: result('SUPPORTED', 0, 'nope') });
    expect(r.ok).toBe(false);
  });
});

describe('DISMISS_FAIR_PAY (FLAGGED, REJECTED)', () => {
  it.each(['FLAGGED', 'REJECTED'] as const)('%s: marks the item DISMISSED and moves no money', (s) => {
    const before = inState(s);
    const l = okLine(before, { type: 'DISMISS_FAIR_PAY', itemId: 'a' });
    expect(l.state).toBe(s);
    expect(l.fairPay.find((f) => f.id === 'a')?.state).toBe('DISMISSED');
    expect(money(l)).toEqual(money(before));
  });

  it('leaves the other items untouched', () => {
    const line = makeLineRecord({ state: 'FLAGGED', disputedCents: c(1), fairPay: [fp('a'), fp('z')] });
    const l = okLine(line, { type: 'DISMISS_FAIR_PAY', itemId: 'a' });
    expect(l.fairPay.map((f) => [f.id, f.state])).toEqual([
      ['a', 'DISMISSED'],
      ['z', 'OPEN'],
    ]);
  });

  it('refuses UNKNOWN_ITEM for an id that is not on the line', () => {
    const r = applyLineEvent(inState('FLAGGED'), { type: 'DISMISS_FAIR_PAY', itemId: 'missing' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.refusal.code).toBe('UNKNOWN_ITEM');
  });

  it('refuses an item that is no longer OPEN', () => {
    const r = applyLineEvent(inState('FLAGGED'), { type: 'DISMISS_FAIR_PAY', itemId: 'b' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.refusal.code).toBe('ILLEGAL_TRANSITION');
  });
});

describe('CONCEDE (FLAGGED, CONTESTED, REJECTED -> CLEAN)', () => {
  it.each(['FLAGGED', 'CONTESTED', 'REJECTED'] as const)('%s -> CLEAN with disputed 0 and held unchanged', (s) => {
    const l = okLine(inState(s), { type: 'CONCEDE' });
    expect(l.state).toBe('CLEAN');
    expect(money(l)).toEqual({ released: 0, held: INVOICED, disputed: 0, credited: 0 });
  });

  it('marks open Fair-Pay items CONCEDED and leaves dismissed ones dismissed', () => {
    const l = okLine(inState('FLAGGED'), { type: 'CONCEDE' });
    expect(l.fairPay.map((f) => [f.id, f.state])).toEqual([
      ['a', 'CONCEDED'],
      ['b', 'DISMISSED'],
    ]);
  });

  it('closes an open contest as UPHELD', () => {
    const l = okLine(inState('CONTESTED'), { type: 'CONCEDE' });
    expect(l.contest).toEqual({ state: 'UPHELD', openedAt: '2026-12-02T10:00:00.000Z' });
  });

  it('keeps a rejected contest REJECTED', () => {
    const l = okLine(inState('REJECTED'), { type: 'CONCEDE' });
    expect(l.contest?.state).toBe('REJECTED');
  });
});

describe('CONTEST (FLAGGED -> CONTESTED)', () => {
  it('opens a contest and moves no money', () => {
    const before = inState('FLAGGED');
    const l = okLine(before, { type: 'CONTEST' });
    expect(l.state).toBe('CONTESTED');
    expect(l.contest?.state).toBe('OPEN');
    expect(money(l)).toEqual(money(before));
  });

  it('applyLineEvent records the fixed placeholder instant (core reads no clock)', () => {
    const l = okLine(inState('FLAGGED'), { type: 'CONTEST' });
    expect(l.contest?.openedAt).toBe(CONTEST_OPENED_AT_UNSET);
  });

  it('applyLineEventAt records the instant the adapter passes', () => {
    const r = applyLineEventAt(inState('FLAGGED'), { type: 'CONTEST' }, '2026-12-03T08:15:00.000Z');
    expect(r.ok && r.line.contest).toEqual({ state: 'OPEN', openedAt: '2026-12-03T08:15:00.000Z' });
  });

  it('applyLineEvent records the instant a CONTEST event carries (INT-1)', () => {
    const l = okLine(inState('FLAGGED'), { type: 'CONTEST', at: '2026-12-03T08:15:00.000Z' });
    expect(l.contest).toEqual({ state: 'OPEN', openedAt: '2026-12-03T08:15:00.000Z' });
  });

  it('applyLineEventAt wins over the instant on the event', () => {
    const r = applyLineEventAt(inState('FLAGGED'), { type: 'CONTEST', at: '2026-12-01T00:00:00.000Z' }, '2026-12-03T08:15:00.000Z');
    expect(r.ok && r.line.contest?.openedAt).toBe('2026-12-03T08:15:00.000Z');
  });

  it('applyLineEventAt ignores the instant for events other than CONTEST', () => {
    const a = applyLineEventAt(inState('CONTESTED'), { type: 'UPHOLD' }, '2030-01-01T00:00:00.000Z');
    expect(a.ok && a.line.contest?.openedAt).toBe('2026-12-02T10:00:00.000Z');
  });
});

describe('UPHOLD / REJECT (CONTESTED -> CLEAN / REJECTED)', () => {
  it('UPHOLD: CLEAN, disputed 0, contest UPHELD', () => {
    const l = okLine(inState('CONTESTED'), { type: 'UPHOLD' });
    expect(l.state).toBe('CLEAN');
    expect(l.disputedCents).toBe(0);
    expect(l.heldCents).toBe(INVOICED);
    expect(l.contest?.state).toBe('UPHELD');
  });

  it('REJECT: REJECTED, disputed unchanged, contest REJECTED', () => {
    const l = okLine(inState('CONTESTED'), { type: 'REJECT' });
    expect(l.state).toBe('REJECTED');
    expect(l.disputedCents).toBe(40_000);
    expect(l.contest?.state).toBe('REJECTED');
  });
});

describe.each(['ACCEPT_CREDIT', 'SHORT_PAY'] as const)('%s (FLAGGED, REJECTED)', (type) => {
  const ev: LineEvent = type === 'SHORT_PAY' ? { type, gate: ALLOWED } : { type };

  it.each(['FLAGGED', 'REJECTED'] as const)('%s: credit on a partly disputed line leaves the rest payable (CLEAN)', (s) => {
    const l = okLine(inState(s), ev);
    expect(l.state).toBe('CLEAN');
    expect(money(l)).toEqual({ released: 0, held: 60_000, disputed: 0, credited: 40_000 });
    const paid = okLine(l, { type: 'RELEASE' });
    expect(paid.state).toBe('SETTLED');
    expect(money(paid)).toEqual({ released: 60_000, held: 0, disputed: 0, credited: 40_000 });
  });

  it('fully disputed line: credit takes held to 0 and SETTLES it', () => {
    const line = makeLineRecord({ state: 'FLAGGED', invoicedCents: c(48_000), heldCents: c(48_000), disputedCents: c(48_000) });
    const l = okLine(line, ev);
    expect(l.state).toBe('SETTLED');
    expect(money(l)).toEqual({ released: 0, held: 0, disputed: 0, credited: 48_000 });
  });

  it('after a partial release, credit settles the line', () => {
    const released = okLine(inState('FLAGGED'), { type: 'RELEASE' });
    const l = okLine(released, ev);
    expect(l.state).toBe('SETTLED');
    expect(money(l)).toEqual({ released: 60_000, held: 0, disputed: 0, credited: 40_000 });
  });
});

describe('SHORT_PAY guard', () => {
  it('refuses GATE_REFUSED when gate.allowed is false, carrying the gate decision', () => {
    const before = inState('FLAGGED');
    const r = applyLineEvent(before, { type: 'SHORT_PAY', gate: REFUSED });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.refusal.code).toBe('GATE_REFUSED');
      expect(r.refusal.gate).toEqual(REFUSED);
      expect(r.refusal.message).toBe(REFUSED.message);
    }
  });

  it('an illegal state is refused as ILLEGAL_TRANSITION even with an allowing gate', () => {
    const r = applyLineEvent(inState('CONTESTED'), { type: 'SHORT_PAY', gate: ALLOWED });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.refusal.code).toBe('ILLEGAL_TRANSITION');
  });
});

describe('every legal transition succeeds and every illegal one is refused', () => {
  const cases: [LineState, LineEventType, boolean][] = [];
  for (const s of ALL_STATES) {
    for (const t of Object.keys(EVENTS) as LineEventType[]) cases.push([s, t, LEGAL_FROM[t].includes(s)]);
  }

  it.each(cases)('%s + %s -> legal: %s', (state, type, legal) => {
    const before = inState(state);
    const snapshot = structuredClone(before);
    const r = applyLineEvent(before, EVENTS[type]);
    expect(before).toEqual(snapshot); // never mutates its input
    expect(r.ok).toBe(legal);
    if (r.ok) {
      expect(lineInvariantHolds(r.line)).toBe(true);
      expect(r.line.invoicedCents).toBe(before.invoicedCents);
    } else {
      expect(r.refusal.code).toBe('ILLEGAL_TRANSITION');
      expect(r.refusal.message).toContain(String(before.lineNo));
    }
  });

  it('the matrix covers 6 states x 10 events', () => {
    expect(cases).toHaveLength(60);
    expect(cases.filter(([, , legal]) => legal)).toHaveLength(20);
  });

  it('SETTLED is absorbing: every event is refused', () => {
    for (const t of Object.keys(EVENTS) as LineEventType[]) {
      const r = applyLineEvent(inState('SETTLED'), EVENTS[t]);
      expect(r.ok, t).toBe(false);
    }
  });

  it('an unknown event type is refused', () => {
    const r = applyLineEvent(inState('CLEAN'), { type: 'BOGUS' } as unknown as LineEvent);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.refusal.code).toBe('ILLEGAL_TRANSITION');
  });
});

describe('a line that holds nothing is SETTLED rather than stuck in CLEAN', () => {
  it('a zero-amount line that passes the match settles at once', () => {
    const l = okLine(pendingLine(makeLine({ invoicedCents: c(0) })), { type: 'MATCHED', result: result('SUPPORTED', 0) });
    expect(l.state).toBe('SETTLED');
    expect(money(l)).toEqual({ released: 0, held: 0, disputed: 0, credited: 0 });
  });

  it('a zero-amount flagged line settles when conceded', () => {
    const flagged = okLine(pendingLine(makeLine({ invoicedCents: c(0) })), { type: 'MATCHED', result: result('PARTIAL', 0) });
    expect(flagged.state).toBe('FLAGGED');
    expect(okLine(flagged, { type: 'CONCEDE' }).state).toBe('SETTLED');
  });

  it('a zero-amount contested line settles when the contest is upheld', () => {
    const flagged = okLine(pendingLine(makeLine({ invoicedCents: c(0) })), { type: 'MATCHED', result: result('UNSUPPORTED', 0) });
    const contested = okLine(flagged, { type: 'CONTEST' });
    expect(okLine(contested, { type: 'UPHOLD' }).state).toBe('SETTLED');
  });

  it('a line that still holds money stays CLEAN (payable) after CONCEDE', () => {
    expect(okLine(inState('FLAGGED'), { type: 'CONCEDE' }).state).toBe('CLEAN');
  });
});

describe('SGR-3: a SUPPORTED result disputes nothing, whatever its disputedCents says', () => {
  it('MATCHED with a SUPPORTED result and disputedCents 50,000 gives CLEAN with disputed 0', () => {
    const l = okLine(pendingLine(makeLine({ id: 'line-1', invoicedCents: c(INVOICED) })), {
      type: 'MATCHED',
      result: { lineId: 'line-1', status: 'SUPPORTED', disputedCents: c(50_000), verdicts: [] },
    });
    expect(l.state).toBe('CLEAN');
    expect(money(l)).toEqual({ released: 0, held: INVOICED, disputed: 0, credited: 0 });
  });

  it('RECHECK with a SUPPORTED result and disputedCents 50,000 gives CLEAN with disputed 0', () => {
    const l = okLine(inState('FLAGGED'), {
      type: 'RECHECK',
      result: { lineId: 'line-1', status: 'SUPPORTED', disputedCents: c(50_000), verdicts: [] },
    });
    expect(l.state).toBe('CLEAN');
    expect(l.disputedCents).toBe(0);
  });
});

describe('REV-1: a line with an OPEN contest is never SETTLED', () => {
  /** CONTESTED with nothing disputed (a rule whose amount at issue rounded to 0). */
  const contestedZero = (): LineRecord =>
    makeLineRecord({
      invoicedCents: c(INVOICED),
      state: 'CONTESTED',
      disputedCents: c(0),
      contest: { state: 'OPEN', openedAt: '2026-12-02T10:00:00.000Z' },
    });

  it('RELEASE pays everything held but keeps the line CONTESTED with its contest OPEN', () => {
    const l = okLine(contestedZero(), { type: 'RELEASE' });
    expect(l.state).toBe('CONTESTED');
    expect(l.contest?.state).toBe('OPEN');
    expect(money(l)).toEqual({ released: INVOICED, held: 0, disputed: 0, credited: 0 });
  });

  it('the contest stays answerable: UPHOLD, CONCEDE and a passing RECHECK settle the line; REJECT leaves it REJECTED', () => {
    const released = okLine(contestedZero(), { type: 'RELEASE' });
    const upheld = okLine(released, { type: 'UPHOLD' });
    expect([upheld.state, upheld.contest?.state]).toEqual(['SETTLED', 'UPHELD']);
    const conceded = okLine(released, { type: 'CONCEDE' });
    expect([conceded.state, conceded.contest?.state]).toEqual(['SETTLED', 'UPHELD']);
    const rechecked = okLine(released, { type: 'RECHECK', result: result('SUPPORTED', 0) });
    expect([rechecked.state, rechecked.contest?.state]).toEqual(['SETTLED', 'UPHELD']);
    const rejected = okLine(released, { type: 'REJECT' });
    expect([rejected.state, rejected.contest?.state]).toEqual(['REJECTED', 'REJECTED']);
    // A rejected line holding nothing settles on the vendor's credit (0 cents).
    const credited = okLine(rejected, { type: 'ACCEPT_CREDIT' });
    expect(credited.state).toBe('SETTLED');
    expect(money(credited)).toEqual({ released: INVOICED, held: 0, disputed: 0, credited: 0 });
  });

  it('a further RELEASE on the CONTESTED line holding 0 has nothing to release', () => {
    const released = okLine(contestedZero(), { type: 'RELEASE' });
    const r = applyLineEvent(released, { type: 'RELEASE' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.refusal.code).toBe('NOTHING_TO_RELEASE');
  });

  it('RELEASE of a partly disputed CONTESTED line keeps it CONTESTED and holds the dispute', () => {
    const l = okLine(inState('CONTESTED'), { type: 'RELEASE' });
    expect(l.state).toBe('CONTESTED');
    expect(money(l)).toEqual({ released: 60_000, held: 40_000, disputed: 40_000, credited: 0 });
  });
});

describe('REV-8: SHORT_PAY needs a decision of the SHORT_PAY gate', () => {
  it.each(['RELEASE', 'CLOSE', 'SUBMIT'] as const)('an allowed %s decision is GATE_REFUSED and moves nothing', (gate) => {
    const before = inState('FLAGGED');
    const r = applyLineEvent(before, { type: 'SHORT_PAY', gate: { ...ALLOWED, gate } });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.refusal.code).toBe('GATE_REFUSED');
      expect(r.refusal.message).toContain(`a ${gate} decision`);
    }
  });

  it('a decision that names no gate is GATE_REFUSED', () => {
    const { gate: _g, ...unnamed } = ALLOWED;
    const r = applyLineEvent(inState('REJECTED'), { type: 'SHORT_PAY', gate: unnamed });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.refusal.message).toContain('one with no gate');
  });
});

describe('REV-11: pendingLine refuses amounts that would break the line invariant', () => {
  it.each([-1, -96_000, 1.5, Number.NaN])('invoicedCents %s throws RangeError', (n) => {
    expect(() => pendingLine(makeLine({ invoicedCents: n as unknown as ReturnType<typeof c> }))).toThrow(RangeError);
  });

  it('a zero-amount line is accepted', () => {
    expect(money(pendingLine(makeLine({ invoicedCents: c(0) })))).toEqual({ released: 0, held: 0, disputed: 0, credited: 0 });
  });
});
