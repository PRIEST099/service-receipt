// Gates: SUBMIT, RELEASE, SHORT_PAY, CLOSE. Messages address the decision, never a person.
//
// Precedence when several blockers apply (DECISIONS.md D-010): NOT_READY, MATCH_RUNNING, then
//   SUBMIT    VENDOR_ARREARS (flagged lines of another invoice of the vendor submitted no later than
//             this one; ordered by the adapter's submittedAt, never by the vendor-written period, REV-3)
//   SHORT_PAY BUYER_ARREARS (open contest on any other invoice, REV-4), OPEN_CONTEST, OPEN_FAIR_PAY (D-011)
//   CLOSE     BUYER_ARREARS, OPEN_EXCEPTIONS (a line not SETTLED)
//   RELEASE   always allowed once matched (IN_REVIEW)
// `blockers` lists the items behind the returned code only.
import { openItem } from './arrears';
import type { ArrearsState, GateDecision, GateName, InvoiceSnapshot, InvoiceState, OpenItem } from './types';

const KNOWN_STATES: ReadonlySet<InvoiceState> = new Set<InvoiceState>([
  'DRAFT',
  'BLOCKED_ARREARS',
  'RECEIVED',
  'MATCHING',
  'MATCH_FAILED',
  'IN_REVIEW',
  'CLOSED',
]);

const LABEL: Record<GateName, string> = {
  SUBMIT: 'Submission',
  RELEASE: 'Release',
  SHORT_PAY: 'Short-pay',
  CLOSE: 'Closing the invoice',
};

/** How many blockers a message names before "and N more". */
const MESSAGE_ITEMS = 5;

/**
 * Unknown or unexpected state fails closed with NOT_READY. The decision names the gate and the
 * invoice it was evaluated for (REV-8), so a decision for another gate cannot be replayed.
 */
export function evaluateGate(gate: GateName, snap: InvoiceSnapshot, arrears: ArrearsState): GateDecision {
  if (!Object.prototype.hasOwnProperty.call(LABEL, gate)) {
    return refused('NOT_READY', `The ${String(gate)} decision is not recognised, so nothing moves.`, []);
  }
  const d = decide(gate, snap, arrears);
  const invoiceId = snap?.header?.invoiceId;
  return invoiceId === undefined ? { ...d, gate } : { ...d, gate, invoiceId };
}

/**
 * True when `item` belongs to an invoice submitted no later than `submittedAt`. Both instants are
 * written by the adapter, never by the vendor. An instant that does not parse counts as earlier,
 * so the gate fails closed.
 */
function submittedNoLaterThan(item: OpenItem, submittedAt: string): boolean {
  const theirs = Date.parse(item.invoiceSubmittedAt ?? item.since);
  const ours = Date.parse(submittedAt);
  if (Number.isNaN(theirs) || Number.isNaN(ours)) return true;
  return theirs <= ours;
}

function decide(gate: GateName, snap: InvoiceSnapshot, arrears: ArrearsState): GateDecision {
  const label = LABEL[gate];
  const state = snap?.state;
  if (!KNOWN_STATES.has(state)) {
    return refused('NOT_READY', `${label} is not available: the invoice state ${String(state)} is not recognised.`, []);
  }

  if (gate === 'SUBMIT') {
    if (state !== 'DRAFT' && state !== 'BLOCKED_ARREARS') {
      return refused('NOT_READY', `${label} is not available: the invoice is already ${state}.`, []);
    }
    // "Earlier" is decided by submission order, which the adapter writes, not by the period,
    // which the vendor writes in the CSV and could move to dodge the gate (REV-3).
    const owed = arrears.vendorOwes.filter(
      (i) => i.invoiceId !== snap.header.invoiceId && submittedNoLaterThan(i, snap.header.submittedAt),
    );
    if (owed.length > 0) {
      return refused(
        'VENDOR_ARREARS',
        `${label} is on hold: ${flaggedPhrase(owed)} ${owed.length === 1 ? 'has' : 'have'} no answer.`,
        owed,
      );
    }
    return allowed(`${label} can go ahead: no flagged line on an earlier invoice is waiting for an answer.`);
  }

  if (state === 'MATCHING') {
    return refused('MATCH_RUNNING', `${label} waits for the match to finish.`, []);
  }
  if (state !== 'IN_REVIEW') {
    return refused('NOT_READY', `${label} is not available while the invoice is ${state}.`, []);
  }

  if (gate === 'RELEASE') {
    return allowed(`${label} can go ahead: undisputed money is paid, disputed money stays held.`);
  }

  const buyerOwed = arrears.buyerOwes.filter((i) => i.invoiceId !== snap.header.invoiceId);
  if (buyerOwed.length > 0) {
    return refused(
      'BUYER_ARREARS',
      `${label} is on hold: ${contestPhrase(buyerOwed)} ${buyerOwed.length === 1 ? 'has' : 'have'} no answer.`,
      buyerOwed,
    );
  }

  if (gate === 'SHORT_PAY') {
    const contests = snap.lines
      .filter((l) => l.contest?.state === 'OPEN')
      .map((l) => openItem(snap, l, l.contest?.openedAt ?? snap.header.submittedAt));
    if (contests.length > 0) {
      return refused(
        'OPEN_CONTEST',
        `${label} is on hold: the contest on ${linesPhrase(contests)} of this invoice has no answer.`,
        contests,
      );
    }
    const fairPay = snap.lines
      .filter((l) => (l.state === 'FLAGGED' || l.state === 'REJECTED') && l.fairPay.some((f) => f.state === 'OPEN'))
      .map((l) => openItem(snap, l, snap.header.submittedAt));
    if (fairPay.length > 0) {
      return refused(
        'OPEN_FAIR_PAY',
        `${label} is on hold: Fair-Pay evidence on ${linesPhrase(fairPay)} has been neither dismissed nor conceded.`,
        fairPay,
      );
    }
    return allowed(`${label} can go ahead: no contest or Fair-Pay evidence is open.`);
  }

  // CLOSE
  const unsettled = snap.lines
    .filter((l) => l.state !== 'SETTLED')
    .map((l) => openItem(snap, l, snap.header.submittedAt));
  if (unsettled.length > 0) {
    return refused(
      'OPEN_EXCEPTIONS',
      `${label} is on hold: ${linesPhrase(unsettled)} ${unsettled.length === 1 ? 'is' : 'are'} not settled.`,
      unsettled,
    );
  }
  return allowed(`${label} can go ahead: every line is settled and no contest is waiting for an answer.`);
}

function allowed(message: string): GateDecision {
  return { allowed: true, code: null, message, blockers: [] };
}

function refused(code: NonNullable<GateDecision['code']>, message: string, blockers: OpenItem[]): GateDecision {
  return { allowed: false, code, message, blockers };
}

/** "line 9" or "lines 9, 12 and 3 more". */
function linesPhrase(items: readonly OpenItem[]): string {
  const nos = items.slice(0, MESSAGE_ITEMS).map((i) => String(i.lineNo));
  const more = items.length - nos.length;
  const list = nos.join(', ') + (more > 0 ? ` and ${more} more` : '');
  return `${items.length === 1 ? 'line' : 'lines'} ${list}`;
}

/** Items grouped by invoice: "invoice INV-10 (period ending 2026-10-31) line 12". */
function byInvoice(items: readonly OpenItem[]): string {
  const groups = new Map<string, OpenItem[]>();
  for (const i of items) {
    const g = groups.get(i.invoiceId);
    if (g) g.push(i);
    else groups.set(i.invoiceId, [i]);
  }
  return [...groups.values()]
    .map((g) => `invoice ${g[0]!.invoiceNumber} (period ending ${g[0]!.periodEnd}) ${linesPhrase(g)}`)
    .join('; ');
}

function flaggedPhrase(items: readonly OpenItem[]): string {
  return `${items.length === 1 ? 'the flagged line' : 'the flagged lines'} on ${byInvoice(items)}`;
}

function contestPhrase(items: readonly OpenItem[]): string {
  return `${items.length === 1 ? 'the contest' : 'the contests'} on ${byInvoice(items)}`;
}
