import { describe, expect, it } from 'vitest';
import { computeArrears } from '../../src/core/arrears';
import { evaluateGate } from '../../src/core/gates';
import { applyInvoiceEvent } from '../../src/core/invoiceMachine';
import { applyLineEvent } from '../../src/core/lineMachine';
import type { GateDecision, GateName, InvoiceEvent, InvoiceSnapshot, InvoiceState } from '../../src/core/types';
import { c, makeHeader, makeLineRecord, makeSnapshot } from '../helpers/builders';

// Decisions name their gate as evaluateGate's do (REV-8); the machine refuses any other gate.
const allow = (gate: GateName): GateDecision => ({ allowed: true, code: null, message: 'ok', blockers: [], gate });
const VENDOR_REFUSE: GateDecision = { allowed: false, code: 'VENDOR_ARREARS', message: 'Submission is on hold.', blockers: [], gate: 'SUBMIT' };
const CLOSE_REFUSE: GateDecision = { allowed: false, code: 'OPEN_EXCEPTIONS', message: 'Closing is on hold.', blockers: [], gate: 'CLOSE' };
const NOT_READY: GateDecision = { allowed: false, code: 'NOT_READY', message: 'Not available.', blockers: [], gate: 'SUBMIT' };

const STATES: readonly InvoiceState[] = ['DRAFT', 'BLOCKED_ARREARS', 'RECEIVED', 'MATCHING', 'MATCH_FAILED', 'IN_REVIEW', 'CLOSED'];

const EVENTS: Record<InvoiceEvent['type'], InvoiceEvent> = {
  SUBMIT: { type: 'SUBMIT', gate: allow('SUBMIT') },
  ARREARS_CLEARED: { type: 'ARREARS_CLEARED', gate: allow('SUBMIT') },
  START_MATCH: { type: 'START_MATCH' },
  MATCH_FAILED: { type: 'MATCH_FAILED' },
  MATCH_DONE: { type: 'MATCH_DONE' },
  CLOSE: { type: 'CLOSE', gate: allow('CLOSE') },
};

/** Every legal (from, event) with an allowing gate, and where it goes (D-004). */
const LEGAL: [InvoiceState, InvoiceEvent['type'], InvoiceState][] = [
  ['DRAFT', 'SUBMIT', 'RECEIVED'],
  ['BLOCKED_ARREARS', 'ARREARS_CLEARED', 'RECEIVED'],
  ['RECEIVED', 'START_MATCH', 'MATCHING'],
  ['MATCH_FAILED', 'START_MATCH', 'MATCHING'],
  ['MATCHING', 'MATCH_FAILED', 'MATCH_FAILED'],
  ['MATCHING', 'MATCH_DONE', 'IN_REVIEW'],
  ['IN_REVIEW', 'CLOSE', 'CLOSED'],
];

describe('applyInvoiceEvent: legal transitions', () => {
  it.each(LEGAL)('%s + %s -> %s', (from, type, to) => {
    expect(applyInvoiceEvent(from, EVENTS[type])).toEqual({ ok: true, state: to });
  });

  it('SUBMIT refused by VENDOR_ARREARS moves DRAFT to BLOCKED_ARREARS (a transition, not a refusal)', () => {
    expect(applyInvoiceEvent('DRAFT', { type: 'SUBMIT', gate: VENDOR_REFUSE })).toEqual({ ok: true, state: 'BLOCKED_ARREARS' });
  });

  it('the happy path DRAFT -> RECEIVED -> MATCHING -> IN_REVIEW -> CLOSED', () => {
    let s: InvoiceState = 'DRAFT';
    for (const ev of [EVENTS.SUBMIT, EVENTS.START_MATCH, EVENTS.MATCH_DONE, EVENTS.CLOSE]) {
      const r = applyInvoiceEvent(s, ev);
      if (!r.ok) throw new Error(r.refusal.message);
      s = r.state;
    }
    expect(s).toBe('CLOSED');
  });

  it('MATCH_FAILED retry: MATCHING -> MATCH_FAILED -> MATCHING -> IN_REVIEW', () => {
    const steps: [InvoiceEvent, InvoiceState][] = [
      [EVENTS.MATCH_FAILED, 'MATCH_FAILED'],
      [EVENTS.START_MATCH, 'MATCHING'],
      [EVENTS.MATCH_FAILED, 'MATCH_FAILED'],
      [EVENTS.START_MATCH, 'MATCHING'],
      [EVENTS.MATCH_DONE, 'IN_REVIEW'],
    ];
    let s: InvoiceState = 'MATCHING';
    for (const [ev, want] of steps) {
      const r = applyInvoiceEvent(s, ev);
      expect(r).toEqual({ ok: true, state: want });
      if (r.ok) s = r.state;
    }
  });
});

describe('applyInvoiceEvent: gate guards', () => {
  it('SUBMIT refused for another reason fails closed with GATE_REFUSED', () => {
    const r = applyInvoiceEvent('DRAFT', { type: 'SUBMIT', gate: NOT_READY });
    expect(r).toEqual({ ok: false, refusal: { code: 'GATE_REFUSED', message: NOT_READY.message, gate: NOT_READY } });
  });

  it('ARREARS_CLEARED with a refusing gate stays blocked (GATE_REFUSED)', () => {
    const r = applyInvoiceEvent('BLOCKED_ARREARS', { type: 'ARREARS_CLEARED', gate: VENDOR_REFUSE });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.refusal.code).toBe('GATE_REFUSED');
      expect(r.refusal.gate).toBe(VENDOR_REFUSE);
    }
  });

  it('CLOSE with a refusing gate is GATE_REFUSED', () => {
    const r = applyInvoiceEvent('IN_REVIEW', { type: 'CLOSE', gate: CLOSE_REFUSE });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.refusal.code).toBe('GATE_REFUSED');
  });
});

describe('applyInvoiceEvent: every illegal transition is refused', () => {
  const legal = new Set(LEGAL.map(([f, t]) => `${f}|${t}`));
  const illegal: [InvoiceState, InvoiceEvent['type']][] = [];
  for (const s of STATES) for (const t of Object.keys(EVENTS) as InvoiceEvent['type'][]) if (!legal.has(`${s}|${t}`)) illegal.push([s, t]);

  it('there are 7 x 6 - 7 = 35 illegal pairs', () => {
    expect(illegal).toHaveLength(35);
  });

  it.each(illegal)('%s + %s -> ILLEGAL_TRANSITION', (from, type) => {
    const r = applyInvoiceEvent(from, EVENTS[type]);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.refusal.code).toBe('ILLEGAL_TRANSITION');
      expect(r.refusal.message).toContain(from);
    }
  });

  it('CLOSED is terminal: every event is refused even with allowing gates', () => {
    for (const ev of Object.values(EVENTS)) expect(applyInvoiceEvent('CLOSED', ev).ok).toBe(false);
  });

  it('an unknown event is refused', () => {
    const r = applyInvoiceEvent('DRAFT', { type: 'NOPE' } as unknown as InvoiceEvent);
    expect(r.ok).toBe(false);
  });
});

describe('BLOCKED_ARREARS is released when the vendor answers', () => {
  // October invoice with one FLAGGED line; November submission is blocked until the vendor
  // answers it (here: contests it, which takes the line out of FLAGGED).
  const octHeader = makeHeader({ invoiceId: 'inv-oct', invoiceNumber: 'INV-2026-10', periodStart: '2026-10-01', periodEnd: '2026-10-31' });
  const october: InvoiceSnapshot = makeSnapshot({
    header: octHeader,
    lines: [makeLineRecord({ id: 'oct-12', lineNo: 12, state: 'FLAGGED', disputedCents: c(96_000) })],
  });
  const november: InvoiceSnapshot = makeSnapshot({ state: 'DRAFT', lines: [] });

  it('SUBMIT is refused by VENDOR_ARREARS and the invoice becomes BLOCKED_ARREARS', () => {
    const gate = evaluateGate('SUBMIT', november, computeArrears('vendor-1', [october, november]));
    expect(gate.code).toBe('VENDOR_ARREARS');
    expect(applyInvoiceEvent('DRAFT', { type: 'SUBMIT', gate })).toEqual({ ok: true, state: 'BLOCKED_ARREARS' });
  });

  it.each(['CONTEST', 'CONCEDE', 'ACCEPT_CREDIT'] as const)('after the vendor or buyer answers with %s, ARREARS_CLEARED moves it to RECEIVED', (type) => {
    const answered = applyLineEvent(october.lines[0]!, { type });
    if (!answered.ok) throw new Error(answered.refusal.message);
    const oct2 = { ...october, lines: [answered.line] };
    const blocked: InvoiceSnapshot = { ...november, state: 'BLOCKED_ARREARS' };
    const gate = evaluateGate('SUBMIT', blocked, computeArrears('vendor-1', [oct2, blocked]));
    expect(gate.allowed).toBe(true);
    expect(applyInvoiceEvent('BLOCKED_ARREARS', { type: 'ARREARS_CLEARED', gate })).toEqual({ ok: true, state: 'RECEIVED' });
  });

  it('while the line is still FLAGGED, ARREARS_CLEARED is refused', () => {
    const blocked: InvoiceSnapshot = { ...november, state: 'BLOCKED_ARREARS' };
    const gate = evaluateGate('SUBMIT', blocked, computeArrears('vendor-1', [october, blocked]));
    const r = applyInvoiceEvent('BLOCKED_ARREARS', { type: 'ARREARS_CLEARED', gate });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.refusal.code).toBe('GATE_REFUSED');
  });
});

describe('applyInvoiceEvent: a decision for another gate never authorises a guarded event (REV-8)', () => {
  it.each([
    ['DRAFT', 'SUBMIT', 'RELEASE'],
    ['DRAFT', 'SUBMIT', 'CLOSE'],
    ['BLOCKED_ARREARS', 'ARREARS_CLEARED', 'RELEASE'],
    ['IN_REVIEW', 'CLOSE', 'RELEASE'],
    ['IN_REVIEW', 'CLOSE', 'SHORT_PAY'],
  ] as const)('%s + %s with an allowed %s decision is GATE_REFUSED', (from, type, gate) => {
    const r = applyInvoiceEvent(from, { type, gate: allow(gate) });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.refusal.code).toBe('GATE_REFUSED');
      expect(r.refusal.message).toContain(`got a ${gate} decision`);
    }
  });

  it('a decision that names no gate is refused', () => {
    const r = applyInvoiceEvent('IN_REVIEW', { type: 'CLOSE', gate: { allowed: true, code: null, message: 'ok', blockers: [] } });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.refusal.message).toContain('one with no gate');
  });

  it('an evaluated RELEASE decision cannot close an invoice that the CLOSE gate refuses', () => {
    const snap = makeSnapshot({ lines: [makeLineRecord({ state: 'FLAGGED', disputedCents: c(96_000) })] });
    const arrears = computeArrears('vendor-1', [snap]);
    expect(evaluateGate('CLOSE', snap, arrears).code).toBe('OPEN_EXCEPTIONS');
    const r = applyInvoiceEvent('IN_REVIEW', { type: 'CLOSE', gate: evaluateGate('RELEASE', snap, arrears) });
    expect(r.ok).toBe(false);
  });
});
