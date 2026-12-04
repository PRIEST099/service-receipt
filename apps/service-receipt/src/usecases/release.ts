// releaseUndisputed use case (ARCHITECTURE.md section 4, "Write order without transactions").
// Written in M2 together with its interrupted-release and two-actors tests, because DECISIONS.md
// REV-17 requires those two tests as soon as src/usecases exists. The "Release undisputed" button
// is M3; nothing in the M2 UI calls this yet.
//
// Order: finish any PENDING release first; evaluate RELEASE; insert the releases row as PENDING
// with each line's pre-release state and held (the guards) and the per-line parts (REV-15); apply
// the guarded line updates; insert the ledger rows (deterministic ids, so repeats are no-ops);
// mark the row DONE. All under the invoice lock.
import { computeArrears } from '../core/arrears';
import { evaluateGate } from '../core/gates';
import { hashId } from '../core/ids';
import { applyLineEvent } from '../core/lineMachine';
import { releaseLedger, releaseUndisputed as coreRelease } from '../core/release';
import type { Cents, GateDecision, Release } from '../core/types';
import type { Actor, Ports, StoredRelease } from '../ports';
import { RESOLVER_LOCK_MS, withInvoiceLock } from './lock';

export type ReleaseOutcome =
  | { ok: true; release: Release; releasedCents: Cents; finishedPending: boolean }
  | { ok: false; code: 'BUSY' | 'NOT_FOUND' | 'GATE_REFUSED' | 'NOTHING_TO_RELEASE'; message: string; gate?: GateDecision; finishedPending?: boolean };

/** Completes a PENDING release left by an interrupted call. Returns it, or null when there was none. */
export async function finishPendingRelease(ports: Ports, invoiceId: string): Promise<StoredRelease | null> {
  const { repo } = ports;
  const pending = await repo.pendingRelease(invoiceId);
  if (!pending) return null;
  const row = await repo.getInvoiceRow(invoiceId);
  const before = await repo.getInvoice(invoiceId);
  if (!row || !before) return null;
  const parts = new Map((pending.release.parts ?? []).map((p) => [p.lineId, p.amountCents]));
  for (const guard of pending.guards) {
    const line = before.lines.find((l) => l.id === guard.lineId);
    // Still in its pre-release state: the update never landed, apply it now.
    if (!line || line.state !== guard.fromState || line.heldCents !== guard.fromHeld) continue;
    const next = applyLineEvent(line, { type: 'RELEASE' });
    if (!next.ok) continue;
    const amount = next.line.releasedCents - line.releasedCents;
    if (amount !== parts.get(line.id)) {
      console.warn(`finishPendingRelease ${pending.release.id}: line ${line.lineNo} would release ${amount}, the release recorded ${String(parts.get(line.id))}; left as is`);
      continue;
    }
    await repo.updateLine(invoiceId, next.line, { state: line.state, heldCents: line.heldCents });
  }
  const after = await repo.getInvoice(invoiceId);
  if (!after) return null;
  await repo.insertLedger(row.header.vendorId, pending.release.id, releaseLedger(pending.release, after), pending.release.at, row.demo);
  await repo.markReleaseDone(pending.release.id);
  return pending;
}

export async function releaseUndisputed(ports: Ports, invoiceId: string, actor: Actor): Promise<ReleaseOutcome> {
  const { repo, clock } = ports;
  const locked = await withInvoiceLock(ports, invoiceId, RESOLVER_LOCK_MS, async (): Promise<ReleaseOutcome> => {
    const finished = await finishPendingRelease(ports, invoiceId);
    const row = await repo.getInvoiceRow(invoiceId);
    const snap = await repo.getInvoice(invoiceId);
    if (!row || !snap) return { ok: false, code: 'NOT_FOUND', message: 'No invoice was found.' };

    const vendorInvoices = await repo.listVendorInvoices(row.header.vendorId);
    const gate = evaluateGate('RELEASE', snap, computeArrears(row.header.vendorId, vendorInvoices));
    if (!gate.allowed) return { ok: false, code: 'GATE_REFUSED', message: gate.message, gate, finishedPending: !!finished };

    const seq = await repo.countReleases(invoiceId);
    const now = clock.now();
    const result = coreRelease(snap, seq, now);
    if (result.release.releasedCents === 0) {
      if (finished) return { ok: true, release: finished.release, releasedCents: finished.release.releasedCents, finishedPending: true };
      return { ok: false, code: 'NOTHING_TO_RELEASE', message: 'Every undisputed amount on this invoice has already been released.' };
    }
    const byId = new Map(snap.lines.map((l) => [l.id, l]));
    const guards = result.release.lineIds.map((id) => {
      const l = byId.get(id)!;
      return { lineId: id, fromState: l.state, fromHeld: l.heldCents as number };
    });

    await repo.appendAudit({
      id: hashId([invoiceId, 'RELEASE', String(seq)], 40),
      at: now,
      actor: actor.accountId,
      actorType: actor.type,
      invoiceId,
      event: 'RELEASE',
      detail: { releaseId: result.release.id, seq, releasedCents: result.release.releasedCents, lines: result.release.lineIds.length },
    });
    await repo.insertRelease({ release: result.release, state: 'PENDING', actor: actor.accountId, guards });
    const updated = new Map(result.lines.map((l) => [l.id, l]));
    for (const g of guards) {
      await repo.updateLine(invoiceId, updated.get(g.lineId)!, { state: g.fromState, heldCents: g.fromHeld as Cents });
    }
    await repo.insertLedger(row.header.vendorId, result.release.id, result.ledger, now, row.demo);
    await repo.markReleaseDone(result.release.id);
    return { ok: true, release: result.release, releasedCents: result.release.releasedCents, finishedPending: !!finished };
  });
  return locked.busy ? { ok: false, code: 'BUSY', message: 'This invoice is being updated. Try again in a few seconds.' } : locked.value;
}
