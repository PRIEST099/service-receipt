import { describe, expect, it } from 'vitest';
import { computeArrears } from '../../src/core/arrears';
import { evaluateGate } from '../../src/core/gates';
import { applyLineEvent } from '../../src/core/lineMachine';
import type {
  ArrearsState,
  FairPayItem,
  GateDecision,
  GateName,
  InvoiceSnapshot,
  InvoiceState,
  LineRecord,
  OpenItem,
} from '../../src/core/types';
import { c, makeHeader, makeLineRecord, makeSnapshot } from '../helpers/builders';

const NONE: ArrearsState = { vendorOwes: [], buyerOwes: [] };
const OPENED = '2026-11-20T12:00:00.000Z';
const GATES: readonly GateName[] = ['SUBMIT', 'RELEASE', 'SHORT_PAY', 'CLOSE'];

const octHeader = makeHeader({
  invoiceId: 'inv-oct',
  invoiceNumber: 'INV-2026-10',
  periodStart: '2026-10-01',
  periodEnd: '2026-10-31',
  submittedAt: '2026-11-01T09:00:00.000Z',
});

function item(over: Partial<OpenItem> = {}): OpenItem {
  return { invoiceId: 'inv-oct', invoiceNumber: 'INV-2026-10', periodEnd: '2026-10-31', lineId: 'oct-12', lineNo: 12, since: OPENED, ...over };
}

function fp(state: FairPayItem['state'] = 'OPEN'): FairPayItem {
  return { id: 'fp1', kind: 'COMMENTED_ON_SIBLING', source: 'jira', summary: 's', evidence: [], state };
}

const settled = (id: string, lineNo: number): LineRecord =>
  makeLineRecord({ id, lineNo, state: 'SETTLED', heldCents: c(0), releasedCents: c(96_000) });
const flagged = (id: string, lineNo: number, over: Partial<LineRecord> = {}): LineRecord =>
  makeLineRecord({ id, lineNo, state: 'FLAGGED', disputedCents: c(96_000), ...over });

function nov(lines: LineRecord[], state: InvoiceState = 'IN_REVIEW'): InvoiceSnapshot {
  return makeSnapshot({ state, lines });
}

/** Messages address the decision, never a person. */
function expectImpersonal(d: GateDecision): void {
  expect(d.message.length).toBeGreaterThan(0);
  expect(d.message).not.toMatch(/\b(you|your|vendor must|buyer must|please)\b/i);
}

describe('evaluateGate: fails closed', () => {
  it.each(GATES)('%s on an unknown invoice state is NOT_READY', (g) => {
    const d = evaluateGate(g, { ...nov([]), state: 'WEIRD' as InvoiceState }, NONE);
    expect(d).toMatchObject({ allowed: false, code: 'NOT_READY', blockers: [] });
    expectImpersonal(d);
  });

  it('an unknown state is named in the message (the KNOWN_STATES check)', () => {
    for (const g of GATES) {
      const d = evaluateGate(g, { ...nov([]), state: 'WEIRD' as InvoiceState }, NONE);
      expect(d.message).toContain('the invoice state WEIRD is not recognised');
    }
  });

  it('every decision names the gate and the invoice it was evaluated for (REV-8)', () => {
    for (const g of GATES) {
      expect(evaluateGate(g, nov([]), NONE)).toMatchObject({ gate: g, invoiceId: 'inv-nov' });
      expect(evaluateGate(g, nov([], 'DRAFT'), NONE)).toMatchObject({ gate: g, invoiceId: 'inv-nov' });
    }
  });

  it('an unknown gate name is NOT_READY', () => {
    const d = evaluateGate('PAY_EVERYTHING' as GateName, nov([]), NONE);
    expect(d).toMatchObject({ allowed: false, code: 'NOT_READY' });
  });
});

describe('SUBMIT', () => {
  const draft = nov([], 'DRAFT');

  it('allowed in DRAFT with no arrears', () => {
    const d = evaluateGate('SUBMIT', draft, NONE);
    expect(d).toMatchObject({ allowed: true, code: null, blockers: [] });
    expectImpersonal(d);
  });

  it('refuses VENDOR_ARREARS for flagged lines from an earlier period, naming invoice and lines', () => {
    const owed = [item({ lineId: 'oct-9', lineNo: 9 }), item({ lineId: 'oct-17', lineNo: 17 })];
    const d = evaluateGate('SUBMIT', draft, { vendorOwes: owed, buyerOwes: [] });
    expect(d.allowed).toBe(false);
    expect(d.code).toBe('VENDOR_ARREARS');
    expect(d.blockers).toEqual(owed);
    expect(d.message).toContain('INV-2026-10');
    expect(d.message).toContain('lines 9, 17');
    expect(d.message).toMatch(/^Submission is on hold/);
    expectImpersonal(d);
  });

  // REV-3 supersedes D-009's period filter: "earlier" is the submission order the adapter writes,
  // because the vendor writes the period and could move it to dodge the gate.
  it('counts flagged lines of an earlier-submitted invoice whatever its period (REV-3)', () => {
    const earlier = { invoiceSubmittedAt: '2026-11-01T09:00:00.000Z' };
    for (const periodEnd of ['2026-10-31', '2026-11-01', '2026-11-30', '2099-12-31']) {
      const d = evaluateGate('SUBMIT', draft, { vendorOwes: [item({ ...earlier, periodEnd })], buyerOwes: [] });
      expect(d.code, periodEnd).toBe('VENDOR_ARREARS');
    }
  });

  it('ignores flagged lines of an invoice submitted after this one (REV-3)', () => {
    const later = item({ invoiceSubmittedAt: '2026-12-01T09:00:00.001Z', periodEnd: '2026-10-31' });
    expect(evaluateGate('SUBMIT', draft, { vendorOwes: [later], buyerOwes: [] }).allowed).toBe(true);
    const sameInstant = item({ invoiceSubmittedAt: draft.header.submittedAt });
    expect(evaluateGate('SUBMIT', draft, { vendorOwes: [sameInstant], buyerOwes: [] }).code).toBe('VENDOR_ARREARS');
  });

  it('fails closed when a submission instant does not parse (REV-3)', () => {
    const odd = item({ invoiceSubmittedAt: 'not-an-instant' });
    expect(evaluateGate('SUBMIT', draft, { vendorOwes: [odd], buyerOwes: [] }).code).toBe('VENDOR_ARREARS');
  });

  it('falls back to `since` (the submittedAt of a vendor item) when the item has no invoiceSubmittedAt', () => {
    expect(evaluateGate('SUBMIT', draft, { vendorOwes: [item({ since: '2026-11-01T09:00:00.000Z' })], buyerOwes: [] }).code).toBe('VENDOR_ARREARS');
    expect(evaluateGate('SUBMIT', draft, { vendorOwes: [item({ since: '2026-12-02T09:00:00.000Z' })], buyerOwes: [] }).allowed).toBe(true);
  });

  it('end to end: moving the draft period back over the earlier invoice does not dodge the gate', () => {
    const october = makeSnapshot({ header: octHeader, lines: [flagged('oct-1', 1)] });
    const arrears = computeArrears('vendor-1', [october]);
    for (const periodStart of ['2026-11-01', '2026-10-31', '2026-09-01']) {
      const d = evaluateGate('SUBMIT', makeSnapshot({ state: 'DRAFT', lines: [], header: makeHeader({ periodStart }) }), arrears);
      expect(d.code, periodStart).toBe('VENDOR_ARREARS');
    }
  });

  it('ignores items of the invoice being submitted', () => {
    const own = item({ invoiceId: 'inv-nov', periodEnd: '2026-10-01' });
    expect(evaluateGate('SUBMIT', draft, { vendorOwes: [own], buyerOwes: [] }).allowed).toBe(true);
  });

  it('buyer arrears never blocks the vendor\'s submission', () => {
    expect(evaluateGate('SUBMIT', draft, { vendorOwes: [], buyerOwes: [item()] }).allowed).toBe(true);
  });

  it('is evaluable in BLOCKED_ARREARS', () => {
    const blocked = nov([], 'BLOCKED_ARREARS');
    expect(evaluateGate('SUBMIT', blocked, NONE).allowed).toBe(true);
    expect(evaluateGate('SUBMIT', blocked, { vendorOwes: [item()], buyerOwes: [] }).code).toBe('VENDOR_ARREARS');
  });

  it.each(['RECEIVED', 'MATCHING', 'MATCH_FAILED', 'IN_REVIEW', 'CLOSED'] as const)('is NOT_READY in %s', (s) => {
    expect(evaluateGate('SUBMIT', nov([], s), NONE)).toMatchObject({ allowed: false, code: 'NOT_READY' });
  });
});

describe('RELEASE', () => {
  it('always allowed in IN_REVIEW, even with arrears, open contests and Fair-Pay items', () => {
    const lines = [flagged('a', 1, { fairPay: [fp()] }), makeLineRecord({ id: 'b', lineNo: 2, state: 'CONTESTED', contest: { state: 'OPEN', openedAt: OPENED } })];
    const d = evaluateGate('RELEASE', nov(lines), { vendorOwes: [item()], buyerOwes: [item()] });
    expect(d).toMatchObject({ allowed: true, code: null });
    expectImpersonal(d);
  });

  it('MATCH_RUNNING while matching', () => {
    expect(evaluateGate('RELEASE', nov([], 'MATCHING'), NONE)).toMatchObject({ allowed: false, code: 'MATCH_RUNNING' });
  });

  it.each(['DRAFT', 'BLOCKED_ARREARS', 'RECEIVED', 'MATCH_FAILED', 'CLOSED'] as const)('NOT_READY in %s', (s) => {
    expect(evaluateGate('RELEASE', nov([], s), NONE)).toMatchObject({ allowed: false, code: 'NOT_READY' });
  });
});

describe('SHORT_PAY', () => {
  it('allowed when nothing is open', () => {
    const d = evaluateGate('SHORT_PAY', nov([flagged('l17', 17)]), NONE);
    expect(d).toMatchObject({ allowed: true, code: null, blockers: [] });
    expectImpersonal(d);
  });

  it('BUYER_ARREARS: an open contest on an earlier invoice, named in the message', () => {
    const d = evaluateGate('SHORT_PAY', nov([flagged('l17', 17)]), { vendorOwes: [], buyerOwes: [item()] });
    expect(d.code).toBe('BUYER_ARREARS');
    expect(d.blockers).toEqual([item()]);
    expect(d.message).toBe(
      'Short-pay is on hold: the contest on invoice INV-2026-10 (period ending 2026-10-31) line 12 has no answer.',
    );
    expectImpersonal(d);
  });

  it('BUYER_ARREARS comes before an open Fair-Pay item (event script step 7a, D-010)', () => {
    const lines = [flagged('l9', 9, { fairPay: [fp()] }), flagged('l17', 17)];
    expect(evaluateGate('SHORT_PAY', nov(lines), { vendorOwes: [], buyerOwes: [item()] }).code).toBe('BUYER_ARREARS');
  });

  it('vendor arrears does not block the buyer\'s short-pay', () => {
    expect(evaluateGate('SHORT_PAY', nov([flagged('l17', 17)]), { vendorOwes: [item()], buyerOwes: [] }).allowed).toBe(true);
  });

  it('OPEN_CONTEST: an open contest on this invoice (arrears items for this invoice are not buyer arrears)', () => {
    const line = makeLineRecord({ id: 'l30', lineNo: 30, state: 'CONTESTED', disputedCents: c(48_000), contest: { state: 'OPEN', openedAt: OPENED } });
    const snap = nov([line, flagged('l17', 17, { fairPay: [fp()] })]);
    const d = evaluateGate('SHORT_PAY', snap, computeArrears('vendor-1', [snap]));
    expect(d.code).toBe('OPEN_CONTEST');
    expect(d.blockers).toEqual([
      {
        invoiceId: 'inv-nov',
        invoiceNumber: 'INV-2026-11',
        periodEnd: '2026-11-30',
        lineId: 'l30',
        lineNo: 30,
        since: OPENED,
        invoiceSubmittedAt: '2026-12-01T09:00:00.000Z',
      },
    ]);
    expect(d.message).toContain('line 30');
    expectImpersonal(d);
  });

  it.each(['FLAGGED', 'REJECTED'] as const)('OPEN_FAIR_PAY: an open item on a %s line', (state) => {
    const line = makeLineRecord({ id: 'l9', lineNo: 9, state, disputedCents: c(1_440), fairPay: [fp()] });
    const d = evaluateGate('SHORT_PAY', nov([line]), NONE);
    expect(d.code).toBe('OPEN_FAIR_PAY');
    expect(d.blockers.map((b) => b.lineNo)).toEqual([9]);
    expect(d.message).toContain('line 9');
    expectImpersonal(d);
  });

  it('dismissed or conceded items, and open items on CLEAN lines, do not block (D-011)', () => {
    const lines = [
      flagged('a', 1, { fairPay: [fp('DISMISSED')] }),
      flagged('b', 2, { fairPay: [fp('CONCEDED')] }),
      makeLineRecord({ id: 'c', lineNo: 3, state: 'CLEAN', fairPay: [fp('OPEN')] }),
    ];
    expect(evaluateGate('SHORT_PAY', nov(lines), NONE).allowed).toBe(true);
  });

  it('buyer arrears clears on answer: UPHOLD or REJECT of the October contest unblocks short-pay', () => {
    const octLine = makeLineRecord({ id: 'oct-12', lineNo: 12, state: 'CONTESTED', disputedCents: c(96_000), contest: { state: 'OPEN', openedAt: OPENED } });
    const october = makeSnapshot({ header: octHeader, lines: [octLine] });
    const snap = nov([flagged('l17', 17)]);
    expect(evaluateGate('SHORT_PAY', snap, computeArrears('vendor-1', [october, snap])).code).toBe('BUYER_ARREARS');
    for (const type of ['UPHOLD', 'REJECT'] as const) {
      const r = applyLineEvent(octLine, { type });
      if (!r.ok) throw new Error(r.refusal.message);
      const answered = { ...october, lines: [r.line] };
      expect(evaluateGate('SHORT_PAY', snap, computeArrears('vendor-1', [answered, snap])).allowed, type).toBe(true);
    }
  });

  it('MATCH_RUNNING while matching, NOT_READY before review', () => {
    expect(evaluateGate('SHORT_PAY', nov([], 'MATCHING'), NONE).code).toBe('MATCH_RUNNING');
    expect(evaluateGate('SHORT_PAY', nov([], 'RECEIVED'), NONE).code).toBe('NOT_READY');
    expect(evaluateGate('SHORT_PAY', nov([], 'CLOSED'), NONE).code).toBe('NOT_READY');
  });
});

describe('CLOSE', () => {
  it('allowed when every line is SETTLED and no buyer arrears', () => {
    const d = evaluateGate('CLOSE', nov([settled('a', 1), settled('b', 2)]), { vendorOwes: [item()], buyerOwes: [] });
    expect(d).toMatchObject({ allowed: true, code: null });
    expectImpersonal(d);
  });

  it('OPEN_EXCEPTIONS lists every line not SETTLED, including CLEAN lines still holding money', () => {
    const lines = [settled('a', 1), makeLineRecord({ id: 'b', lineNo: 2, state: 'CLEAN' }), flagged('c', 3)];
    const d = evaluateGate('CLOSE', nov(lines), NONE);
    expect(d.code).toBe('OPEN_EXCEPTIONS');
    expect(d.blockers.map((b) => b.lineId)).toEqual(['b', 'c']);
    expect(d.message).toBe('Closing the invoice is on hold: lines 2, 3 are not settled.');
  });

  it('BUYER_ARREARS comes before OPEN_EXCEPTIONS', () => {
    const d = evaluateGate('CLOSE', nov([flagged('c', 3)]), { vendorOwes: [], buyerOwes: [item()] });
    expect(d.code).toBe('BUYER_ARREARS');
  });

  it('BUYER_ARREARS blocks even when every line is settled', () => {
    const d = evaluateGate('CLOSE', nov([settled('a', 1)]), { vendorOwes: [], buyerOwes: [item()] });
    expect(d).toMatchObject({ allowed: false, code: 'BUYER_ARREARS' });
  });

  it('a long blocker list is shortened in the message but complete in blockers', () => {
    const lines = Array.from({ length: 8 }, (_, i) => flagged(`l${i + 1}`, i + 1));
    const d = evaluateGate('CLOSE', nov(lines), NONE);
    expect(d.blockers).toHaveLength(8);
    expect(d.message).toContain('lines 1, 2, 3, 4, 5 and 3 more');
  });

  it('MATCH_RUNNING while matching; NOT_READY once CLOSED', () => {
    expect(evaluateGate('CLOSE', nov([], 'MATCHING'), NONE).code).toBe('MATCH_RUNNING');
    expect(evaluateGate('CLOSE', nov([], 'CLOSED'), NONE).code).toBe('NOT_READY');
  });
});

describe('each refusal code is reachable', () => {
  it('produces all seven codes', () => {
    const codes = new Set<string | null>([
      evaluateGate('SUBMIT', nov([], 'DRAFT'), { vendorOwes: [item()], buyerOwes: [] }).code,
      evaluateGate('SHORT_PAY', nov([]), { vendorOwes: [], buyerOwes: [item()] }).code,
      evaluateGate('CLOSE', nov([flagged('a', 1)]), NONE).code,
      evaluateGate('SHORT_PAY', nov([flagged('a', 1, { fairPay: [fp()] })]), NONE).code,
      evaluateGate('SHORT_PAY', nov([makeLineRecord({ state: 'CONTESTED', contest: { state: 'OPEN', openedAt: OPENED } })]), NONE).code,
      evaluateGate('RELEASE', nov([], 'MATCHING'), NONE).code,
      evaluateGate('RELEASE', nov([], 'DRAFT'), NONE).code,
    ]);
    expect([...codes].sort()).toEqual(
      ['BUYER_ARREARS', 'MATCH_RUNNING', 'NOT_READY', 'OPEN_CONTEST', 'OPEN_EXCEPTIONS', 'OPEN_FAIR_PAY', 'VENDOR_ARREARS'].sort(),
    );
  });
});
