// Judge-path replay: runs the event script (ARCHITECTURE.md section 1, demoScript.ts) on
// demoFixture(anchor) through the real engine. The golden test (test/golden) and `npm run demo`
// both call this one function, so the figures the demo prints are the figures the test checks
// (DECISIONS.md INT-2; it replaces the two copies FGR-4 described).
//
// The M2 use cases do the same with ports; here the adapter's part (attaching Fair-Pay items,
// keeping the ledger, numbering releases, choosing instants) is done inline, as D-012 and D-013
// describe. PURE: every instant is derived from the anchor; no clock, no I/O.
import { computeArrears } from '../arrears';
import { findCounterEvidence } from '../fairpay';
import { evaluateGate } from '../gates';
import { applyInvoiceEvent } from '../invoiceMachine';
import { applyLineEvent, pendingLine } from '../lineMachine';
import { matchInvoice } from '../match';
import { formatCents } from '../money';
import { releaseUndisputed } from '../release';
import { invoiceTotals } from '../totals';
import type {
  ArrearsState,
  GateDecision,
  InvoiceEvent,
  InvoiceLine,
  InvoiceSnapshot,
  InvoiceTotals,
  IsoDate,
  IsoInstant,
  LedgerEntry,
  LineEvent,
  LineRecord,
  LineResult,
  LineState,
  Refusal,
  Release,
} from '../types';
import { addDays, DEMO_FLAGGED, demoFixture, type DemoFixture } from './demo';
import { EVENT_SCRIPT, type JudgePathFigures, type ScriptStepId } from './demoScript';

export type ContestAnswer = 'UPHOLD' | 'REJECT';

export interface ReplayOptions {
  /** How the buyer answers the October contest in step 7a (the script allows either). */
  octoberAnswer: ContestAnswer;
}

export interface StepOutcome {
  step: ScriptStepId;
  /** One line on what happened, for the demo printout. */
  note: string;
  totals: InvoiceTotals;
  november: InvoiceSnapshot;
  october: InvoiceSnapshot;
  ledger: LedgerEntry[];
  releases: Release[];
  /** Gate evaluated during the step (7a and 7d: SHORT_PAY, 7f: CLOSE). */
  gate?: GateDecision;
  /** Refusals the step expected and received (7a: the refused SHORT_PAY). */
  refusals: Refusal[];
  /** Match results computed during the step (3: MATCHED, 6: RECHECK). */
  results?: LineResult[];
  lineStates: Record<number, LineState>;
}

export interface Replay {
  fixture: DemoFixture;
  /** SUBMIT gate before the November invoice is received. */
  submitGate: GateDecision;
  steps: StepOutcome[];
}

interface RunState {
  fx: DemoFixture;
  november: InvoiceSnapshot;
  october: InvoiceSnapshot;
  ledger: LedgerEntry[];
  releases: Release[];
}

type StepExtra = Pick<StepOutcome, 'note' | 'gate' | 'refusals' | 'results'>;

/** The InvoiceLine fields of a LineRecord (what a re-match reads). */
export function toInvoiceLine(r: LineRecord): InvoiceLine {
  const l: InvoiceLine = { id: r.id, lineNo: r.lineNo, kind: r.kind, invoicedCents: r.invoicedCents, description: r.description };
  if (r.personKey !== undefined) l.personKey = r.personKey;
  if (r.role !== undefined) l.role = r.role;
  if (r.ticketKey !== undefined) l.ticketKey = r.ticketKey;
  if (r.milestoneId !== undefined) l.milestoneId = r.milestoneId;
  if (r.minutes !== undefined) l.minutes = r.minutes;
  if (r.rateCents !== undefined) l.rateCents = r.rateCents;
  return l;
}

function mustApply(line: LineRecord, ev: LineEvent, where: string): LineRecord {
  const r = applyLineEvent(line, ev);
  if (!r.ok) throw new Error(`${where}: ${ev.type} on line ${line.lineNo} refused: ${r.refusal.code} ${r.refusal.message}`);
  return r.line;
}

function mustInvoice(snap: InvoiceSnapshot, ev: InvoiceEvent, where: string): InvoiceSnapshot {
  const r = applyInvoiceEvent(snap.state, ev);
  if (!r.ok) throw new Error(`${where}: invoice ${ev.type} refused: ${r.refusal.code} ${r.refusal.message}`);
  return { ...snap, state: r.state };
}

function lineNo(snap: InvoiceSnapshot, n: number): LineRecord {
  const l = snap.lines.find((x) => x.lineNo === n);
  if (!l) throw new Error(`no line ${n} on ${snap.header.invoiceNumber}`);
  return l;
}

function replaceLine(snap: InvoiceSnapshot, line: LineRecord): InvoiceSnapshot {
  return { ...snap, lines: snap.lines.map((l) => (l.id === line.id ? line : l)) };
}

/** D-012: the caller attaches Fair-Pay to FLAGGED lines, keeping the state of known items. */
function attachFairPay(line: LineRecord, fx: DemoFixture): LineRecord {
  if (line.state !== 'FLAGGED') return line;
  const known = new Map(line.fairPay.map((i) => [i.id, i.state]));
  const found = findCounterEvidence(toInvoiceLine(line), line.verdicts, fx.counterEvidence, fx.sow);
  return { ...line, fairPay: found.map((i) => ({ ...i, state: known.get(i.id) ?? i.state })) };
}

function arrears(s: RunState): ArrearsState {
  return computeArrears(s.fx.vendorId, [s.october, s.november]);
}

/** Fixed instants for the run, all derived from the anchor (core never reads a clock). */
function instant(anchor: IsoDate, dayOffset: number, hhmm: string): IsoInstant {
  return `${addDays(anchor, dayOffset)}T${hhmm}:00.000Z`;
}

function match(s: RunState, counts: Record<string, number | null>): LineResult[] {
  return matchInvoice(s.november.lines.map(toInvoiceLine), {
    invoice: s.november.header,
    sow: s.fx.sow,
    ledger: s.ledger,
    tickets: s.fx.tickets,
    counts,
    enabled: s.fx.enabled,
  });
}

function release(s: RunState, now: IsoInstant): string {
  const r = releaseUndisputed(s.november, s.releases.length, now);
  s.november = { ...s.november, lines: r.lines };
  s.ledger = [...s.ledger, ...r.ledger];
  s.releases = [...s.releases, r.release];
  return `release #${r.release.seq} paid ${formatCents(r.release.releasedCents)} on ${r.release.lineIds.length} line(s)`;
}

const CREDIT_STATES: ReadonlySet<LineState> = new Set<LineState>(['FLAGGED', 'REJECTED']);
const RECHECK_STATES: ReadonlySet<LineState> = new Set<LineState>(['FLAGGED', 'CONTESTED', 'REJECTED']);

function runStep(s: RunState, step: ScriptStepId, opts: ReplayOptions): StepExtra {
  const where = `step ${step}`;
  const anchor = s.fx.anchor;
  switch (step) {
    case '3': {
      // MATCHED x34, then the invoice moves MATCHING -> IN_REVIEW.
      const results = match(s, s.fx.countsBefore);
      const byId = new Map(results.map((r) => [r.lineId, r]));
      const lines = s.november.lines.map((l) => {
        const result = byId.get(l.id);
        if (!result) throw new Error(`${where}: no match result for line ${l.lineNo}`);
        return attachFairPay(mustApply(l, { type: 'MATCHED', result }, where), s.fx);
      });
      s.november = mustInvoice({ ...s.november, lines }, { type: 'MATCH_DONE' }, where);
      const flagged = s.november.lines.filter((l) => l.state === 'FLAGGED').map((l) => l.lineNo);
      return { note: `flagged lines: ${flagged.join(', ')}`, refusals: [], results };
    }
    case '4':
    case '7e':
      return { note: release(s, instant(anchor, 1, step === '4' ? '10:00' : '16:00')), refusals: [] };
    case '6': {
      // Three Sev-1 bugs closed: re-count, RECHECK every line with an open exception.
      const results = match(s, s.fx.countsAfter);
      const byId = new Map(results.map((r) => [r.lineId, r]));
      const lines = s.november.lines.map((l) => {
        if (!RECHECK_STATES.has(l.state)) return l;
        const result = byId.get(l.id);
        if (!result) throw new Error(`${where}: no match result for line ${l.lineNo}`);
        return attachFairPay(mustApply(l, { type: 'RECHECK', result }, where), s.fx);
      });
      s.november = { ...s.november, lines };
      return { note: `line 34 is now ${lineNo(s.november, DEMO_FLAGGED.milestone.lineNo).state}`, refusals: [], results };
    }
    case '7a': {
      // Short-pay is refused while the October contest is unanswered; then the buyer answers it.
      const gate = evaluateGate('SHORT_PAY', s.november, arrears(s));
      const refusals: Refusal[] = [];
      for (const l of s.november.lines) {
        if (!CREDIT_STATES.has(l.state)) continue;
        const r = applyLineEvent(l, { type: 'SHORT_PAY', gate });
        if (r.ok) throw new Error(`${where}: SHORT_PAY on line ${l.lineNo} was applied, expected a refusal`);
        refusals.push(r.refusal);
      }
      const contested = s.october.lines.filter((l) => l.contest?.state === 'OPEN');
      if (contested.length !== 1) throw new Error(`${where}: expected one open October contest, found ${contested.length}`);
      s.october = replaceLine(s.october, mustApply(contested[0]!, { type: opts.octoberAnswer }, where));
      const answered = opts.octoberAnswer === 'UPHOLD' ? 'upheld' : 'rejected';
      return {
        note: `short-pay refused: ${gate.code}: ${gate.message} Then the buyer ${answered} the October contest on line ${contested[0]!.lineNo}.`,
        gate,
        refusals,
      };
    }
    case '7b': {
      const l9 = mustApply(lineNo(s.november, DEMO_FLAGGED.noFootprint.lineNo), { type: 'CONCEDE' }, where);
      s.november = replaceLine(s.november, l9);
      return { note: `line 9 conceded after ${l9.fairPay.length} Fair-Pay item(s)`, refusals: [] };
    }
    case '7c': {
      // The (simulated) vendor contests line 30 with the instant the adapter would record.
      const at = instant(anchor, 1, '13:00');
      const contested = mustApply(lineNo(s.november, DEMO_FLAGGED.outOfScope.lineNo), { type: 'CONTEST', at }, where);
      s.november = replaceLine(s.november, mustApply(contested, { type: 'UPHOLD' }, where));
      return { note: `line 30 contested by the vendor at ${at} and upheld`, refusals: [] };
    }
    case '7d': {
      const gate = evaluateGate('SHORT_PAY', s.november, arrears(s));
      if (!gate.allowed) throw new Error(`${where}: SHORT_PAY gate refused: ${gate.code} ${gate.message}`);
      const credited: number[] = [];
      const lines = s.november.lines.map((l) => {
        if (!CREDIT_STATES.has(l.state)) return l;
        credited.push(l.lineNo);
        return mustApply(l, { type: 'SHORT_PAY', gate }, where);
      });
      s.november = { ...s.november, lines };
      return { note: `short-pay approved: line(s) ${credited.join(', ')} credited`, gate, refusals: [] };
    }
    case '7f': {
      const gate = evaluateGate('CLOSE', s.november, arrears(s));
      if (gate.allowed) s.november = mustInvoice(s.november, { type: 'CLOSE', gate }, where);
      const note = gate.allowed ? `close allowed; invoice is ${s.november.state}` : `close refused: ${gate.code}: ${gate.message}`;
      return { note, gate, refusals: [] };
    }
    default: {
      const never: never = step;
      throw new Error(`unknown script step ${String(never)}`);
    }
  }
}

/** Replays every step of the event script, in order, and records the outcome after each one. */
export function replayDemo(anchor: IsoDate, opts: ReplayOptions = { octoberAnswer: 'UPHOLD' }): Replay {
  const fx = demoFixture(anchor);
  const s: RunState = {
    fx,
    november: { header: fx.november.header, state: 'DRAFT', lines: fx.november.lines.map(pendingLine) },
    october: fx.october,
    ledger: [...fx.ledger],
    releases: [],
  };

  // Steps 1-2: the vendor submits; the SUBMIT gate checks vendor arrears; the match starts.
  const submitGate = evaluateGate('SUBMIT', s.november, arrears(s));
  s.november = mustInvoice(s.november, { type: 'SUBMIT', gate: submitGate }, 'submit');
  s.november = mustInvoice(s.november, { type: 'START_MATCH' }, 'submit');

  const steps: StepOutcome[] = [];
  for (const scripted of EVENT_SCRIPT) {
    const extra = runStep(s, scripted.step, opts);
    steps.push({
      step: scripted.step,
      ...extra,
      totals: invoiceTotals(s.november),
      november: s.november,
      october: s.october,
      ledger: s.ledger,
      releases: s.releases,
      lineStates: Object.fromEntries(s.november.lines.map((l) => [l.lineNo, l.state])),
    });
  }
  return { fixture: fx, submitGate, steps };
}

function outcome(r: Replay, id: ScriptStepId): StepOutcome {
  const o = r.steps.find((x) => x.step === id);
  if (!o) throw new Error(`replay has no step ${id}`);
  return o;
}

function lineOf(o: StepOutcome, n: number): LineRecord {
  return lineNo(o.november, n);
}

/**
 * The judge-path figures (ARCHITECTURE.md section 1, steps 3 to 7) read off a replay: every
 * number comes from the engine's state after the step the judge path names it in.
 */
export function judgePath(r: Replay): JudgePathFigures {
  const s3 = outcome(r, '3');
  const s4 = outcome(r, '4');
  const s6 = outcome(r, '6');
  const s7a = outcome(r, '7a');
  const s7b = outcome(r, '7b');
  const s7c = outcome(r, '7c');
  const s7d = outcome(r, '7d');
  const s7e = outcome(r, '7e');
  const s7f = outcome(r, '7f');

  const l17 = lineOf(s4, DEMO_FLAGGED.billedTwice.lineNo);
  const earlierIds = new Set(r.fixture.october.lines.map((l) => l.id));
  const l17Links = (l17.verdicts.find((v) => v.rule === 'BILLED_TWICE' && v.status !== 'SUPPORTED')?.evidence ?? []).some(
    (e) => e.type === 'ledgerLine' && earlierIds.has(e.ref),
  );
  const l34 = lineOf(s6, DEMO_FLAGGED.milestone.lineNo);
  const l9Before = lineOf(s7a, DEMO_FLAGGED.noFootprint.lineNo);
  const l9 = lineOf(s7b, DEMO_FLAGGED.noFootprint.lineNo);
  const l30 = lineOf(s7c, DEMO_FLAGGED.outOfScope.lineNo);
  const l17Credited = lineOf(s7d, DEMO_FLAGGED.billedTwice.lineNo);

  return {
    lineCount: s3.november.lines.length,
    cleanLines: s3.november.lines.filter((l) => l.state === 'CLEAN').length,
    flaggedLineNos: s3.november.lines.filter((l) => l.state === 'FLAGGED').map((l) => l.lineNo).sort((a, b) => a - b),
    invoicedCents: s3.totals.invoicedCents,
    firstReleaseCents: s4.releases[0]?.releasedCents ?? 0,
    line17Cents: l17.invoicedCents,
    line17LinksEarlierInvoiceLine: l17Links,
    line34Cents: l34.invoicedCents,
    line34PayableAfterRecheck: l34.state === 'CLEAN' && l34.disputedCents === 0 && l34.heldCents === l34.invoicedCents,
    shortPayRefusedWith: s7a.gate && !s7a.gate.allowed ? s7a.gate.code : null,
    shortPayAllowedAfterAnswer: s7d.gate?.allowed === true,
    line9FairPayItems: l9Before.fairPay.length,
    line9ConcededCents: l9.state === 'CLEAN' && l9.disputedCents === 0 ? l9.heldCents : 0,
    line30WonCents: l30.contest?.state === 'UPHELD' && l30.disputedCents === 0 ? l30.heldCents : 0,
    line17CreditedCents: l17Credited.creditedCents,
    secondReleaseCents: s7e.releases[1]?.releasedCents ?? 0,
    paidCents: s7f.totals.releasedCents,
    creditedCents: s7f.totals.creditedCents,
    closeAllowed: s7f.gate?.allowed === true && s7f.november.state === 'CLOSED',
  };
}
