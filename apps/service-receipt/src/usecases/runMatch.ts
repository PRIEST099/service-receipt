// runMatch: the match-q consumer's use case (ARCHITECTURE.md section 5, "Match worker").
//
// RECEIVED or MATCH_FAILED -> MATCHING (match_seq + 1) -> every PENDING line gets MATCHED, with its
// verdicts and, for a flagged line, its Jira-sourced Fair-Pay items -> IN_REVIEW. Delivery is at
// least once and the worker can stop anywhere, so:
//   - an invoice already IN_REVIEW (or in any state the worker does not own) is a no-op;
//   - a MATCHING invoice resumes: lines already past PENDING are skipped, the rest are matched;
//   - verdicts and Fair-Pay items are written before the guarded line update, and `lines_done`
//     after it, so a retry never applies MATCHED twice.
// Any error moves the invoice to MATCH_FAILED (the panel offers a retry) and is audited.
import { findCounterEvidence } from '../core/fairpay';
import { hashId } from '../core/ids';
import { applyInvoiceEvent } from '../core/invoiceMachine';
import { applyLineEvent } from '../core/lineMachine';
import { matchInvoice } from '../core/match';
import { defaultEnabledRules } from '../core/rules/index';
import type { CounterEvidenceInput, FairPayItem, InvoiceLine, LineRecord } from '../core/types';
import type { Ports } from '../ports';
import { WORKER_LOCK_MS, withInvoiceLock } from './lock';

export type MatchOutcome = 'DONE' | 'NOOP' | 'BUSY' | 'FAILED';

/** The InvoiceLine fields of a stored line (what the rules read). */
export function invoiceLineOf(l: LineRecord): InvoiceLine {
  const line: InvoiceLine = { id: l.id, lineNo: l.lineNo, kind: l.kind, invoicedCents: l.invoicedCents, description: l.description };
  if (l.personKey !== undefined) line.personKey = l.personKey;
  if (l.role !== undefined) line.role = l.role;
  if (l.ticketKey !== undefined) line.ticketKey = l.ticketKey;
  if (l.milestoneId !== undefined) line.milestoneId = l.milestoneId;
  if (l.minutes !== undefined) line.minutes = l.minutes;
  if (l.rateCents !== undefined) line.rateCents = l.rateCents;
  return line;
}

/** D-012: new items keep the state of an item with the same id that already exists. */
export function mergeFairPay(found: FairPayItem[], existing: FairPayItem[]): FairPayItem[] {
  const prior = new Map(existing.map((i) => [i.id, i.state]));
  return found.map((i) => ({ ...i, state: prior.get(i.id) ?? i.state }));
}

export async function runMatch(ports: Ports, invoiceId: string): Promise<MatchOutcome> {
  const { repo, clock, evidence, settings } = ports;
  const locked = await withInvoiceLock(ports, invoiceId, WORKER_LOCK_MS, async (): Promise<MatchOutcome> => {
    const row = await repo.getInvoiceRow(invoiceId);
    if (!row) return 'NOOP';
    let matchSeq = row.matchSeq;

    if (row.state === 'RECEIVED' || row.state === 'MATCH_FAILED') {
      const started = applyInvoiceEvent(row.state, { type: 'START_MATCH' });
      if (!started.ok) return 'NOOP';
      matchSeq += 1;
      if (!(await repo.setInvoiceState(invoiceId, row.state, 'MATCHING', { matchSeq, linesDone: 0 }))) return 'NOOP';
      await repo.appendAudit({
        id: hashId([invoiceId, 'MATCH_STARTED', String(matchSeq)], 40),
        at: clock.now(),
        actor: 'app',
        actorType: 'app',
        invoiceId,
        event: 'MATCH_STARTED',
        detail: { matchSeq },
      });
    } else if (row.state !== 'MATCHING') {
      return 'NOOP';
    }

    try {
      const snap = await repo.getInvoice(invoiceId);
      const sow = await repo.getSow(row.sowId);
      if (!snap || !sow) throw new Error(sow ? 'invoice lines not found' : `SOW ${row.sowId} not found`);
      const lines = [...snap.lines].sort((a, b) => a.lineNo - b.lineNo);
      const plain = lines.map(invoiceLineOf);
      const { realSiteRules } = await settings.get();
      const ledger = await repo.ledgerForVendor(snap.header.vendorId);
      const ticketKeys = plain.map((l) => l.ticketKey).filter((k): k is string => !!k);
      const { tickets, counts } = await evidence.collect({ header: snap.header, sow: sow.sow, people: sow.people, ticketKeys });
      const results = matchInvoice(plain, { invoice: snap.header, sow: sow.sow, ledger, tickets, counts, enabled: defaultEnabledRules(realSiteRules) });
      const byId = new Map(results.map((r) => [r.lineId, r]));

      const flagged = plain.filter((l) => byId.get(l.id)?.status !== 'SUPPORTED' && lines.find((x) => x.id === l.id)?.state === 'PENDING');
      let counter: CounterEvidenceInput | null = null;
      if (flagged.length > 0) counter = await evidence.counterEvidence({ header: snap.header, people: sow.people, lines: flagged, tickets });

      let done = 0;
      for (const line of lines) {
        done += 1;
        if (line.state !== 'PENDING') continue; // matched before an interruption
        const result = byId.get(line.id);
        if (!result) throw new Error(`no match result for line ${line.lineNo}`);
        const next = applyLineEvent(line, { type: 'MATCHED', result });
        if (!next.ok) throw new Error(`line ${line.lineNo}: ${next.refusal.message}`);
        await repo.saveVerdicts(invoiceId, line.id, result.verdicts, matchSeq);
        if (next.line.state === 'FLAGGED' && counter) {
          const items = mergeFairPay(findCounterEvidence(invoiceLineOf(line), result.verdicts, counter, sow.sow), line.fairPay);
          await repo.saveFairPay(invoiceId, line.id, items);
        }
        await repo.updateLine(invoiceId, next.line, { state: line.state, heldCents: line.heldCents });
        await repo.setLinesDone(invoiceId, done);
      }

      const finished = applyInvoiceEvent('MATCHING', { type: 'MATCH_DONE' });
      if (!finished.ok) throw new Error(finished.refusal.message);
      const now = clock.now();
      await repo.setInvoiceState(invoiceId, 'MATCHING', finished.state, { matchedAt: now, linesDone: lines.length });
      const flaggedCount = results.filter((r) => r.status !== 'SUPPORTED').length;
      await repo.appendAudit({
        id: hashId([invoiceId, 'MATCH_DONE', String(matchSeq)], 40),
        at: now,
        actor: 'app',
        actorType: 'app',
        invoiceId,
        event: 'MATCH_DONE',
        detail: { matchSeq, lines: lines.length, clean: lines.length - flaggedCount, flagged: flaggedCount },
      });
      return 'DONE';
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      await repo.setInvoiceState(invoiceId, 'MATCHING', 'MATCH_FAILED');
      await repo.appendAudit({
        id: hashId([invoiceId, 'MATCH_FAILED', String(matchSeq)], 40),
        at: clock.now(),
        actor: 'app',
        actorType: 'app',
        invoiceId,
        event: 'MATCH_FAILED',
        detail: { matchSeq, message: message.slice(0, 300) },
      });
      console.warn(`runMatch ${invoiceId} failed: ${message}`);
      return 'FAILED';
    }
  });
  return locked.busy ? 'BUSY' : locked.value;
}
