// M3 use cases behind the panel buttons, the gate validator and the demo controls (ARCHITECTURE.md
// sections 1, 4 and 5): one line event (concede, dismiss a Fair-Pay item, contest, uphold, reject,
// accept credit), the SHORT_PAY and CLOSE gates (`applyGate`, idempotent), and the recheck that
// re-counts milestones after bugs close. Every write holds `lock:invoice:{id}`, uses the guarded
// line update, saves the contest and Fair-Pay rows the event changed, and writes one audit row.
import { computeArrears } from '../core/arrears';
import { findCounterEvidence } from '../core/fairpay';
import { evaluateGate } from '../core/gates';
import { hashId } from '../core/ids';
import { applyInvoiceEvent } from '../core/invoiceMachine';
import { applyLineEvent } from '../core/lineMachine';
import { matchInvoice } from '../core/match';
import { defaultEnabledRules } from '../core/rules/index';
import type { ArrearsState, GateDecision, GateName, InvoiceSnapshot, LineEvent, LineRecord, LineState } from '../core/types';
import type { Actor, Ports } from '../ports';
import { invoiceLineOf, mergeFairPay } from './runMatch';
import { RESOLVER_LOCK_MS, withInvoiceLock } from './lock';

export type ActionOutcome =
  | { ok: true; changed: number }
  | { ok: false; code: string; message: string; gate?: GateDecision };

const BUSY = { ok: false as const, code: 'BUSY', message: 'This invoice is being updated. Try again in a few seconds.' };

export async function arrearsFor(ports: Pick<Ports, 'repo'>, vendorId: string): Promise<ArrearsState> {
  return computeArrears(vendorId, await ports.repo.listVendorInvoices(vendorId));
}

/** Writes a line that went through `applyLineEvent`: contest and Fair-Pay rows first, then the guarded line row. */
async function persistLine(ports: Ports, snap: InvoiceSnapshot, before: LineRecord, after: LineRecord, note: string): Promise<boolean> {
  const { repo } = ports;
  if (JSON.stringify(after.fairPay) !== JSON.stringify(before.fairPay)) await repo.saveFairPay(snap.header.invoiceId, after.id, after.fairPay);
  if (after.contest && JSON.stringify(after.contest) !== JSON.stringify(before.contest)) {
    await repo.saveContest({ invoiceId: snap.header.invoiceId, vendorId: snap.header.vendorId, lineId: after.id, state: after.contest.state, openedAt: after.contest.openedAt, note });
  }
  if (after.state === before.state && after.heldCents === before.heldCents && after.disputedCents === before.disputedCents && after.creditedCents === before.creditedCents && after.releasedCents === before.releasedCents) return true;
  return repo.updateLine(snap.header.invoiceId, after, { state: before.state, heldCents: before.heldCents });
}

async function audit(ports: Ports, actor: Actor, invoiceId: string, lineId: string | undefined, event: string, detail: Record<string, unknown>): Promise<void> {
  const at = ports.clock.now();
  await ports.repo.appendAudit({ id: hashId([invoiceId, lineId ?? '-', event, at], 40), at, actor: actor.accountId, actorType: actor.type, invoiceId, ...(lineId ? { lineId } : {}), event, detail });
}

/** One event on one line of one invoice. CONTEST gets the adapter's instant; SHORT_PAY goes through applyGate only. */
export async function applyLineAction(
  ports: Ports,
  invoiceId: string,
  lineId: string,
  event: Exclude<LineEvent, { type: 'SHORT_PAY' | 'MATCHED' | 'RECHECK' | 'RELEASE' }>,
  actor: Actor,
  note = '',
): Promise<ActionOutcome> {
  const locked = await withInvoiceLock(ports, invoiceId, RESOLVER_LOCK_MS, async (): Promise<ActionOutcome> => {
    const snap = await ports.repo.getInvoice(invoiceId);
    const line = snap?.lines.find((l) => l.id === lineId);
    if (!snap || !line) return { ok: false, code: 'NOT_FOUND', message: 'That line was not found.' };
    const ev: LineEvent = event.type === 'CONTEST' ? { type: 'CONTEST', at: ports.clock.now() } : event;
    const r = applyLineEvent(line, ev);
    if (!r.ok) return { ok: false, code: r.refusal.code, message: r.refusal.message };
    if (!(await persistLine(ports, snap, line, r.line, note))) return BUSY;
    await audit(ports, actor, invoiceId, lineId, ev.type, {
      lineNo: line.lineNo,
      from: line.state,
      to: r.line.state,
      ...(ev.type === 'DISMISS_FAIR_PAY' ? { itemId: ev.itemId } : {}),
      ...(note ? { note: note.slice(0, 300) } : {}),
    });
    return { ok: true, changed: 1 };
  });
  return locked.busy ? BUSY : locked.value;
}

const CREDIT_STATES: ReadonlySet<LineState> = new Set<LineState>(['FLAGGED', 'REJECTED']);
const RECHECK_STATES: ReadonlySet<LineState> = new Set<LineState>(['FLAGGED', 'CONTESTED', 'REJECTED']);

/** Current decision for a gate, without changing anything (the validator and the panel use it). */
export async function gateDecision(ports: Ports, invoiceId: string, gate: GateName): Promise<GateDecision | null> {
  const snap = await ports.repo.getInvoice(invoiceId);
  if (!snap) return null;
  return evaluateGate(gate, snap, await arrearsFor(ports, snap.header.vendorId));
}

/**
 * SHORT_PAY credits every FLAGGED or REJECTED line; CLOSE moves the invoice to CLOSED. Refused with the
 * gate's own message when the gate refuses. Idempotent: a repeat finds nothing left to do and succeeds.
 */
export async function applyGate(ports: Ports, invoiceId: string, gate: 'SHORT_PAY' | 'CLOSE', actor: Actor): Promise<ActionOutcome> {
  const locked = await withInvoiceLock(ports, invoiceId, RESOLVER_LOCK_MS, async (): Promise<ActionOutcome> => {
    const { repo } = ports;
    const row = await repo.getInvoiceRow(invoiceId);
    const snap = await repo.getInvoice(invoiceId);
    if (!row || !snap) return { ok: false, code: 'NOT_FOUND', message: 'No invoice was found.' };
    if (gate === 'CLOSE' && row.state === 'CLOSED') return { ok: true, changed: 0 };
    if (gate === 'SHORT_PAY' && !snap.lines.some((l) => CREDIT_STATES.has(l.state))) return { ok: true, changed: 0 };

    const decision = evaluateGate(gate, snap, await arrearsFor(ports, snap.header.vendorId));
    if (!decision.allowed) return { ok: false, code: decision.code ?? 'REFUSED', message: decision.message, gate: decision };

    if (gate === 'CLOSE') {
      const r = applyInvoiceEvent(row.state, { type: 'CLOSE', gate: decision });
      if (!r.ok) return { ok: false, code: r.refusal.code, message: r.refusal.message };
      if (!(await repo.setInvoiceState(invoiceId, row.state, r.state))) return BUSY;
      await audit(ports, actor, invoiceId, undefined, 'CLOSE', { from: row.state, to: r.state });
      return { ok: true, changed: 1 };
    }

    let changed = 0;
    const credited: number[] = [];
    for (const line of snap.lines) {
      if (!CREDIT_STATES.has(line.state)) continue;
      const r = applyLineEvent(line, { type: 'SHORT_PAY', gate: decision });
      if (!r.ok) return { ok: false, code: r.refusal.code, message: r.refusal.message };
      if (!(await persistLine(ports, snap, line, r.line, ''))) return BUSY;
      changed += 1;
      credited.push(line.lineNo);
    }
    await audit(ports, actor, invoiceId, undefined, 'SHORT_PAY', { credited });
    return { ok: true, changed };
  });
  return locked.busy ? BUSY : locked.value;
}

/**
 * Re-counts milestones and re-reads Jira for every line with an open exception (FLAGGED, CONTESTED,
 * REJECTED), then applies RECHECK: a milestone whose count now passes becomes payable (CLEAN).
 */
export async function recheck(ports: Ports, invoiceId: string, actor: Actor): Promise<ActionOutcome> {
  const locked = await withInvoiceLock(ports, invoiceId, RESOLVER_LOCK_MS, async (): Promise<ActionOutcome> => {
    const { repo, evidence, settings } = ports;
    const row = await repo.getInvoiceRow(invoiceId);
    const snap = await repo.getInvoice(invoiceId);
    if (!row || !snap) return { ok: false, code: 'NOT_FOUND', message: 'No invoice was found.' };
    if (row.state !== 'IN_REVIEW') return { ok: true, changed: 0 };
    const open = snap.lines.filter((l) => RECHECK_STATES.has(l.state));
    if (open.length === 0) return { ok: true, changed: 0 };
    const sow = await repo.getSow(row.sowId);
    if (!sow) return { ok: false, code: 'NOT_FOUND', message: 'The statement of work was not found.' };
    const plain = open.map(invoiceLineOf);
    const ticketKeys = plain.map((l) => l.ticketKey).filter((k): k is string => !!k);
    const { tickets, counts } = await evidence.collect({ header: snap.header, sow: sow.sow, people: sow.people, ticketKeys });
    const { realSiteRules } = await settings.get();
    const ledger = await repo.ledgerForVendor(snap.header.vendorId);
    const results = matchInvoice(plain, { invoice: snap.header, sow: sow.sow, ledger, tickets, counts, enabled: defaultEnabledRules(realSiteRules) });
    const byId = new Map(results.map((r) => [r.lineId, r]));
    const stillFlagged = plain.filter((l) => byId.get(l.id)?.status !== 'SUPPORTED');
    const counter = stillFlagged.length ? await evidence.counterEvidence({ header: snap.header, people: sow.people, lines: stillFlagged, tickets }) : null;

    let changed = 0;
    for (const line of open) {
      const result = byId.get(line.id);
      if (!result) continue;
      const r = applyLineEvent(line, { type: 'RECHECK', result });
      if (!r.ok) continue;
      let next = r.line;
      if (next.state === 'FLAGGED' && counter) next = { ...next, fairPay: mergeFairPay(findCounterEvidence(invoiceLineOf(line), result.verdicts, counter, sow.sow), line.fairPay) };
      await repo.saveVerdicts(invoiceId, line.id, result.verdicts, row.matchSeq);
      if (!(await persistLine(ports, snap, line, next, ''))) continue;
      if (next.state !== line.state || next.disputedCents !== line.disputedCents) changed += 1;
    }
    if (changed > 0) await audit(ports, actor, invoiceId, undefined, 'RECHECK', { changed, counts });
    return { ok: true, changed };
  });
  return locked.busy ? BUSY : locked.value;
}
