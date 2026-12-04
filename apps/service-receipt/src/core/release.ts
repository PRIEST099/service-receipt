// Release of undisputed money, and the ERP export.
import { csvCell } from './csv';
import { releaseId } from './ids';
import { applyLineEvent } from './lineMachine';
import { centsToDecimal, sumCents, subCents } from './money';
import type {
  Cents,
  InvoiceSnapshot,
  IsoInstant,
  LedgerEntry,
  LineRecord,
  Release,
  ReleasePart as StoredReleasePart,
  ReleaseResult,
} from './types';

/** ERP CSV columns, in order. One row per released line; `amount` is the money released now. */
export const ERP_COLUMNS = [
  'release_id',
  'invoice_number',
  'vendor',
  'period_start',
  'period_end',
  'line_no',
  'line_id',
  'ticket',
  'person',
  'milestone',
  'description',
  'amount',
] as const;

/**
 * Applies RELEASE to every line with held > disputed. Release.id = sha256(invoiceId|seq);
 * seq is the count of earlier releases on the invoice. One ledger entry per released line,
 * paidCents = the amount released by this call.
 *
 * Lines with nothing to release (PENDING, SETTLED, or held <= disputed) are returned unchanged.
 * When no line qualifies the release is 0 cents with no lines and no ledger rows (D-013).
 *
 * `release.parts` carries the amount paid on each line (REV-15). The adapter stores it with the
 * PENDING `releases` row, so a release interrupted after the line update can be finished from
 * the post-release state: `releaseLedger(release, snap)` rebuilds the ledger rows and
 * `toErpCsv(release, snap)` the export, from either snapshot.
 */
export function releaseUndisputed(snap: InvoiceSnapshot, seq: number, now: IsoInstant): ReleaseResult {
  const plan = planRelease(snap);
  const lines = snap.lines.map((l) => plan.updated.get(l.id) ?? l);
  const release: Release = {
    id: releaseId(snap.header.invoiceId, seq),
    invoiceId: snap.header.invoiceId,
    seq,
    releasedCents: sumCents(plan.parts.map((p) => p.amount)),
    lineIds: plan.parts.map((p) => p.line.id),
    at: now,
    parts: plan.parts.map((p) => ({ lineId: p.line.id, amountCents: p.amount })),
  };
  const ledger: LedgerEntry[] = plan.parts.map(({ line, amount }) => ledgerEntry(snap, line, amount));
  return { lines, release, ledger };
}

/**
 * The ledger rows of `release`, rebuilt from its stored parts and the static fields (person,
 * ticket, milestone) of the snapshot's lines. Works on the pre- or post-release snapshot, so an
 * interrupted release can write its ledger rows later (section 4, "finish a PENDING release").
 * Throws when the release has no parts or does not fit the snapshot.
 */
export function releaseLedger(release: Release, snap: InvoiceSnapshot): LedgerEntry[] {
  return resolveParts(release, snap, 'releaseLedger').map(({ line, amount }) => ledgerEntry(snap, line, amount));
}

/**
 * ERP CSV for one release. Sum of amounts = release.releasedCents. Cells escaped via csvCell.
 *
 * Amounts come from `release.parts` when the release carries them (every release made by
 * `releaseUndisputed` does, REV-15); `snap` then only supplies the header and each line's static
 * fields, so the pre- or the post-release snapshot both work. A release without parts (an older
 * stored row) is recomputed from `snap`, which must then be the snapshot the release was computed
 * from. Anything that does not reproduce `release` exactly throws, so an export can never
 * disagree with the money it claims to describe.
 */
export function toErpCsv(release: Release, snap: InvoiceSnapshot): string {
  const parts = resolveParts(release, snap, 'toErpCsv');
  const h = snap.header;
  const rows: string[] = [ERP_COLUMNS.join(',')];
  for (const { line, amount } of parts) {
    const cells = [
      release.id,
      h.invoiceNumber,
      h.vendorId,
      h.periodStart,
      h.periodEnd,
      String(line.lineNo),
      line.id,
      line.ticketKey ?? '',
      line.personKey ?? '',
      line.milestoneId ?? '',
      line.description,
      centsToDecimal(amount),
    ];
    rows.push(cells.map(csvCell).join(','));
  }
  return rows.join('\r\n') + '\r\n';
}

interface ReleasePart {
  /** The line before the release. */
  line: LineRecord;
  amount: Cents;
}

/**
 * The (line, amount) pairs of `release`, checked against it: same invoice, id = releaseId(invoice,
 * seq), line ids in order, amounts summing to releasedCents, every line present in `snap`.
 */
function resolveParts(release: Release, snap: InvoiceSnapshot, who: string): ReleasePart[] {
  if (snap.header.invoiceId !== release.invoiceId) {
    throw new Error(`${who}: release ${release.id} is for another invoice`);
  }
  const mismatch = (why: string): Error =>
    new Error(`${who}: the snapshot does not reproduce release ${release.id} (${why}); pass the pre-release snapshot or a release with its parts`);
  if (release.id !== releaseId(release.invoiceId, release.seq)) throw mismatch('its id is not releaseId(invoiceId, seq)');

  let parts: ReleasePart[];
  if (release.parts !== undefined) {
    const byId = new Map(snap.lines.map((l) => [l.id, l]));
    parts = release.parts.map((p: StoredReleasePart): ReleasePart => {
      const line = byId.get(p.lineId);
      if (line === undefined) throw mismatch(`line ${p.lineId} is not in the snapshot`);
      if (!Number.isSafeInteger(p.amountCents) || p.amountCents <= 0) throw mismatch(`line ${p.lineId} has amount ${String(p.amountCents)}`);
      return { line, amount: p.amountCents };
    });
  } else {
    if (who !== 'toErpCsv') throw mismatch('it carries no parts');
    parts = planRelease(snap).parts;
  }
  const ids = parts.map((p) => p.line.id);
  if (ids.length !== release.lineIds.length || ids.some((id, i) => id !== release.lineIds[i])) {
    throw mismatch('the line ids differ');
  }
  if (sumCents(parts.map((p) => p.amount)) !== release.releasedCents) throw mismatch('the total differs');
  return parts;
}

function planRelease(snap: InvoiceSnapshot): { parts: ReleasePart[]; updated: Map<string, LineRecord> } {
  const parts: ReleasePart[] = [];
  const updated = new Map<string, LineRecord>();
  for (const line of snap.lines) {
    const r = applyLineEvent(line, { type: 'RELEASE' });
    if (!r.ok) continue; // NOTHING_TO_RELEASE, or PENDING / SETTLED
    parts.push({ line, amount: subCents(r.line.releasedCents, line.releasedCents) });
    updated.set(line.id, r.line);
  }
  return { parts, updated };
}

function ledgerEntry(snap: InvoiceSnapshot, line: LineRecord, amount: Cents): LedgerEntry {
  const e: LedgerEntry = {
    invoiceId: snap.header.invoiceId,
    lineId: line.id,
    periodStart: snap.header.periodStart,
    periodEnd: snap.header.periodEnd,
    paidCents: amount,
  };
  if (line.ticketKey !== undefined) e.ticketKey = line.ticketKey;
  if (line.personKey !== undefined) e.personKey = line.personKey;
  if (line.milestoneId !== undefined) e.milestoneId = line.milestoneId;
  return e;
}
