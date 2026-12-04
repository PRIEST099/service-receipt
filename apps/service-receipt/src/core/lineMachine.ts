// Line state machine (ARCHITECTURE.md section 3 "Line state machine", as corrected by section 10).
//
// | Event (actor)            | From -> To                                                    | Money                                   |
// |--------------------------|---------------------------------------------------------------|-----------------------------------------|
// | MATCHED                  | PENDING -> CLEAN or FLAGGED                                   | held = invoiced, disputed = min(held, at issue) |
// | RELEASE (buyer)          | any but PENDING/SETTLED with held > disputed; SETTLED at 0    | released += held - disputed             |
//                             (a line whose contest is OPEN stays CONTESTED at held 0, REV-1)
// | RECHECK                  | FLAGGED, CONTESTED, REJECTED -> CLEAN when the line passes    | disputed = min(held, at issue)          |
// | DISMISS_FAIR_PAY(item)   | FLAGGED, REJECTED                                             | none                                    |
// | CONCEDE (buyer)          | FLAGGED, CONTESTED, REJECTED -> CLEAN                         | disputed = 0                            |
// | CONTEST (vendor)         | FLAGGED -> CONTESTED                                          | none                                    |
// | UPHOLD / REJECT (buyer)  | CONTESTED -> CLEAN / REJECTED                                 | uphold: disputed = 0                    |
// | ACCEPT_CREDIT (vendor)   | FLAGGED, REJECTED -> SETTLED if held reaches 0, else CLEAN    | credited += disputed, held -= disputed  |
// | SHORT_PAY (buyer)        | same as ACCEPT_CREDIT, guard gate.allowed for gate SHORT_PAY  | same as ACCEPT_CREDIT                   |
//
// SETTLED is absorbing: every event on a SETTLED line is refused. No line is ever SETTLED with an
// OPEN contest (REV-1), so every contest can be answered.
import { addCents, cents, minCents, subCents } from './money';
import type {
  Cents,
  FairPayItem,
  InvoiceLine,
  IsoInstant,
  LineEvent,
  LineEventResult,
  LineRecord,
  LineState,
  Refusal,
} from './types';

/**
 * `contest.openedAt` written for a CONTEST event that carries no `at`. Core never reads a clock,
 * so the adapter passes the real instant as `ev.at` (or through `applyLineEventAt`); see SGR-1
 * and INT-1 in DECISIONS.md.
 */
export const CONTEST_OPENED_AT_UNSET: IsoInstant = '1970-01-01T00:00:00.000Z';

/**
 * A freshly ingested line: state PENDING, held = invoiced, every other bucket 0, no verdicts,
 * no Fair-Pay items, no contest (DECISIONS.md D-005: the line invariant holds from ingest on).
 */
export function pendingLine(line: InvoiceLine): LineRecord {
  // Credit notes are out of scope and the parser refuses negatives; a negative amount from any
  // other source (repo row, fixture) would break released + held + credited = invoiced (REV-11).
  if (!Number.isSafeInteger(line.invoicedCents) || line.invoicedCents < 0) {
    throw new RangeError(`pendingLine: line ${line.lineNo} amount ${String(line.invoicedCents)} is not a non-negative integer of cents`);
  }
  const zero = cents(0);
  return {
    ...line,
    state: 'PENDING',
    releasedCents: zero,
    heldCents: line.invoicedCents,
    disputedCents: zero,
    creditedCents: zero,
    verdicts: [],
    fairPay: [],
  };
}

/**
 * Pure transition. Never mutates `line`. Illegal events return a Refusal. CONTEST records
 * `ev.at` as `contest.openedAt`, or CONTEST_OPENED_AT_UNSET when the event carries none.
 */
export function applyLineEvent(line: LineRecord, ev: LineEvent): LineEventResult {
  return applyLineEventAt(line, ev, ev.type === 'CONTEST' && ev.at !== undefined ? ev.at : CONTEST_OPENED_AT_UNSET);
}

/**
 * Same as `applyLineEvent`, with the instant the adapter recorded for the event. It is used only
 * as `contest.openedAt` when the event is CONTEST, and wins over `ev.at`.
 */
export function applyLineEventAt(line: LineRecord, ev: LineEvent, at: IsoInstant): LineEventResult {
  if (line.state === 'SETTLED') {
    return refuse('ILLEGAL_TRANSITION', `Line ${line.lineNo} is settled; ${ev.type} changes nothing on it.`);
  }
  switch (ev.type) {
    case 'MATCHED': {
      if (line.state !== 'PENDING') return illegal(line, ev.type);
      if (ev.result.lineId !== line.id) {
        return refuse('ILLEGAL_TRANSITION', `The match result is for another line, not line ${line.lineNo}.`);
      }
      // held = invoiced; written as invoiced - released - credited so no money can vanish even if
      // a PENDING record ever carried released or credited money (D-005 says both are 0).
      const held = subCents(subCents(line.invoicedCents, line.releasedCents), line.creditedCents);
      const passes = ev.result.status === 'SUPPORTED';
      return okClean({
        ...copy(line),
        state: passes ? 'CLEAN' : 'FLAGGED',
        heldCents: held,
        disputedCents: passes ? cents(0) : clampDisputed(ev.result.disputedCents, held),
        verdicts: [...ev.result.verdicts],
      });
    }
    case 'RECHECK': {
      if (!inStates(line.state, ['FLAGGED', 'CONTESTED', 'REJECTED'])) return illegal(line, ev.type);
      if (ev.result.lineId !== line.id) {
        return refuse('ILLEGAL_TRANSITION', `The recheck result is for another line, not line ${line.lineNo}.`);
      }
      const passes = ev.result.status === 'SUPPORTED';
      const next = copy(line);
      next.verdicts = [...ev.result.verdicts];
      // Money already released is never clawed back: disputed is capped by what is still held.
      next.disputedCents = passes ? cents(0) : clampDisputed(ev.result.disputedCents, line.heldCents);
      if (passes) {
        next.state = 'CLEAN';
        if (next.contest?.state === 'OPEN') next.contest = { ...next.contest, state: 'UPHELD' };
      }
      return okClean(next);
    }
    case 'RELEASE': {
      if (line.state === 'PENDING') return illegal(line, ev.type);
      if (line.heldCents <= line.disputedCents) {
        return refuse('NOTHING_TO_RELEASE', `Line ${line.lineNo} has no undisputed money held.`);
      }
      const amount = subCents(line.heldCents, line.disputedCents);
      const held = line.disputedCents;
      // A line with an OPEN contest stays CONTESTED even when nothing is left held: SETTLED is
      // absorbing, so settling it would leave a contest nobody can answer (REV-1). UPHOLD,
      // CONCEDE or a passing RECHECK then settle it; REJECT leaves it REJECTED with held 0.
      const openContest = line.contest?.state === 'OPEN';
      return ok({
        ...copy(line),
        state: held === 0 && !openContest ? 'SETTLED' : line.state,
        releasedCents: addCents(line.releasedCents, amount),
        heldCents: held,
      });
    }
    case 'DISMISS_FAIR_PAY': {
      if (!inStates(line.state, ['FLAGGED', 'REJECTED'])) return illegal(line, ev.type);
      const item = line.fairPay.find((f) => f.id === ev.itemId);
      if (!item) {
        return refuse('UNKNOWN_ITEM', `Line ${line.lineNo} has no Fair-Pay item ${ev.itemId}.`);
      }
      if (item.state !== 'OPEN') {
        return refuse(
          'ILLEGAL_TRANSITION',
          `Fair-Pay item ${ev.itemId} on line ${line.lineNo} is already ${item.state.toLowerCase()}.`,
        );
      }
      const next = copy(line);
      next.fairPay = next.fairPay.map((f) => (f.id === ev.itemId ? { ...f, state: 'DISMISSED' } : f));
      return ok(next);
    }
    case 'CONCEDE': {
      if (!inStates(line.state, ['FLAGGED', 'CONTESTED', 'REJECTED'])) return illegal(line, ev.type);
      const next = copy(line);
      next.state = 'CLEAN';
      next.disputedCents = cents(0);
      next.fairPay = next.fairPay.map((f): FairPayItem => (f.state === 'OPEN' ? { ...f, state: 'CONCEDED' } : f));
      if (next.contest?.state === 'OPEN') next.contest = { ...next.contest, state: 'UPHELD' };
      return okClean(next);
    }
    case 'CONTEST': {
      if (line.state !== 'FLAGGED') return illegal(line, ev.type);
      return ok({ ...copy(line), state: 'CONTESTED', contest: { state: 'OPEN', openedAt: at } });
    }
    case 'UPHOLD':
    case 'REJECT': {
      if (line.state !== 'CONTESTED') return illegal(line, ev.type);
      const next = copy(line);
      const contestState = ev.type === 'UPHOLD' ? 'UPHELD' : 'REJECTED';
      next.contest = { openedAt: line.contest?.openedAt ?? at, state: contestState };
      if (ev.type === 'UPHOLD') {
        next.state = 'CLEAN';
        next.disputedCents = cents(0);
      } else {
        next.state = 'REJECTED';
      }
      return okClean(next);
    }
    case 'ACCEPT_CREDIT':
    case 'SHORT_PAY': {
      if (!inStates(line.state, ['FLAGGED', 'REJECTED'])) return illegal(line, ev.type);
      if (ev.type === 'SHORT_PAY') {
        if (ev.gate.gate !== 'SHORT_PAY') {
          // A decision evaluated for another gate (RELEASE is always allowed in IN_REVIEW) or
          // built by hand never authorises a short-pay (REV-8).
          return {
            ok: false,
            refusal: {
              code: 'GATE_REFUSED',
              message: `Short-pay needs a SHORT_PAY gate decision; got ${ev.gate.gate === undefined ? 'one with no gate' : `a ${ev.gate.gate} decision`}.`,
              gate: ev.gate,
            },
          };
        }
        if (!ev.gate.allowed) {
          return {
            ok: false,
            refusal: { code: 'GATE_REFUSED', message: ev.gate.message, gate: ev.gate },
          };
        }
      }
      const credit = line.disputedCents;
      const held = subCents(line.heldCents, credit);
      return ok({
        ...copy(line),
        state: held === 0 ? 'SETTLED' : 'CLEAN',
        creditedCents: addCents(line.creditedCents, credit),
        heldCents: held,
        disputedCents: cents(0),
      });
    }
    default: {
      const unknown: { type?: unknown } = ev;
      return refuse('ILLEGAL_TRANSITION', `Unknown line event ${String(unknown.type)}.`);
    }
  }
}

function copy(line: LineRecord): LineRecord {
  const next: LineRecord = { ...line, verdicts: [...line.verdicts], fairPay: line.fairPay.map((f) => ({ ...f })) };
  if (line.contest) next.contest = { ...line.contest };
  return next;
}

function clampDisputed(atIssue: Cents, held: Cents): Cents {
  if (atIssue <= 0) return cents(0);
  return minCents(atIssue, held);
}

function inStates(state: LineState, allowed: readonly LineState[]): boolean {
  return allowed.includes(state);
}

function ok(line: LineRecord): LineEventResult {
  return { ok: true, line };
}

/**
 * A CLEAN line holding nothing has nothing left to pay or dispute, so it is SETTLED (the same
 * "SETTLED if held reaches 0" rule as RELEASE and the credit rows). Without this a zero-amount
 * line would sit in CLEAN forever, RELEASE would refuse it and CLOSE could never pass.
 */
function okClean(line: LineRecord): LineEventResult {
  if (line.state === 'CLEAN' && line.heldCents === 0) return ok({ ...line, state: 'SETTLED' });
  return ok(line);
}

function refuse(code: Refusal['code'], message: string): LineEventResult {
  return { ok: false, refusal: { code, message } };
}

function illegal(line: LineRecord, type: string): LineEventResult {
  return refuse('ILLEGAL_TRANSITION', `${type} is not possible on line ${line.lineNo} while it is ${line.state}.`);
}
