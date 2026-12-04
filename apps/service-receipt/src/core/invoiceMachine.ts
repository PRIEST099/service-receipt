// Invoice state machine: DRAFT -> BLOCKED_ARREARS | RECEIVED -> MATCHING -> IN_REVIEW -> CLOSED;
// BLOCKED_ARREARS -> RECEIVED once the vendor answers; MATCH_FAILED -> MATCHING on retry.
// Events are DECISIONS.md D-004.
import type { GateDecision, GateName, InvoiceEvent, InvoiceEventResult, InvoiceState } from './types';

/** The gate each guarded event needs (REV-8): a decision for any other gate is refused. */
const NEEDS: Record<'SUBMIT' | 'ARREARS_CLEARED' | 'CLOSE', GateName> = {
  SUBMIT: 'SUBMIT',
  ARREARS_CLEARED: 'SUBMIT',
  CLOSE: 'CLOSE',
};

/** Pure transition; see InvoiceEvent in types.ts for the event table. */
export function applyInvoiceEvent(state: InvoiceState, ev: InvoiceEvent): InvoiceEventResult {
  switch (ev.type) {
    case 'SUBMIT':
      if (state !== 'DRAFT') return illegal(state, ev.type);
      if (ev.gate.gate !== NEEDS.SUBMIT) return wrongGate(ev.type, ev.gate);
      if (ev.gate.allowed) return ok('RECEIVED');
      // Refused by vendor arrears: stored as BLOCKED_ARREARS and queued once arrears clear.
      if (ev.gate.code === 'VENDOR_ARREARS') return ok('BLOCKED_ARREARS');
      // Any other refusal (e.g. NOT_READY) fails closed and moves nothing.
      return gateRefused(ev.gate);
    case 'ARREARS_CLEARED':
      if (state !== 'BLOCKED_ARREARS') return illegal(state, ev.type);
      if (ev.gate.gate !== NEEDS.ARREARS_CLEARED) return wrongGate(ev.type, ev.gate);
      return ev.gate.allowed ? ok('RECEIVED') : gateRefused(ev.gate);
    case 'START_MATCH':
      if (state !== 'RECEIVED' && state !== 'MATCH_FAILED') return illegal(state, ev.type);
      return ok('MATCHING');
    case 'MATCH_FAILED':
      if (state !== 'MATCHING') return illegal(state, ev.type);
      return ok('MATCH_FAILED');
    case 'MATCH_DONE':
      if (state !== 'MATCHING') return illegal(state, ev.type);
      return ok('IN_REVIEW');
    case 'CLOSE':
      if (state !== 'IN_REVIEW') return illegal(state, ev.type);
      if (ev.gate.gate !== NEEDS.CLOSE) return wrongGate(ev.type, ev.gate);
      return ev.gate.allowed ? ok('CLOSED') : gateRefused(ev.gate);
    default: {
      const unknown: { type?: unknown } = ev;
      return {
        ok: false,
        refusal: { code: 'ILLEGAL_TRANSITION', message: `Unknown invoice event ${String(unknown.type)}.` },
      };
    }
  }
}

function ok(state: InvoiceState): InvoiceEventResult {
  return { ok: true, state };
}

function illegal(state: InvoiceState, type: string): InvoiceEventResult {
  return {
    ok: false,
    refusal: { code: 'ILLEGAL_TRANSITION', message: `${type} is not possible while the invoice is ${state}.` },
  };
}

function wrongGate(type: keyof typeof NEEDS, gate: GateDecision): InvoiceEventResult {
  const got = gate.gate === undefined ? 'one with no gate' : `a ${gate.gate} decision`;
  return { ok: false, refusal: { code: 'GATE_REFUSED', message: `${type} needs a ${NEEDS[type]} gate decision; got ${got}.`, gate } };
}

function gateRefused(gate: Extract<InvoiceEvent, { gate: unknown }>['gate']): InvoiceEventResult {
  return { ok: false, refusal: { code: 'GATE_REFUSED', message: gate.message, gate } };
}
