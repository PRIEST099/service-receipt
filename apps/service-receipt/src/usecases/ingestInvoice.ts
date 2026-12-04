// ingestInvoice: every ingest route (panel paste in M2; portal, attachment and demo controls
// later) ends here (ARCHITECTURE.md section 5, "Ingest").
//
// - The vendor is the vendor_contacts entry of the request's reporter, never the CSV's `vendor`
//   column (that is only cross-checked by the parser).
// - `submittedAt` is the adapter's clock, never the file.
// - Same bytes again: a no-op (re-queues the match if it never ran). A different file for the same
//   invoice number replaces the lines only while nothing was released, credited or contested.
// - SUBMIT is evaluated; a refusal for vendor arrears stores the invoice as BLOCKED_ARREARS.
// - Write order: audit row, source, lines, then the invoice row (it marks the ingest complete),
//   then the queue push.
import { computeArrears } from '../core/arrears';
import { MAX_BYTES, MAX_LINES, parseInvoiceCsv } from '../core/csv';
import { evaluateGate } from '../core/gates';
import { hashId, invoiceId as makeInvoiceId, sha256Hex } from '../core/ids';
import { applyInvoiceEvent } from '../core/invoiceMachine';
import { pendingLine } from '../core/lineMachine';
import { sumCents } from '../core/money';
import type { Cents, ImportWarning, InvoiceState, SkippedRow } from '../core/types';
import type { Actor, InvoiceRow, InvoiceSource, Ports } from '../ports';
import { RESOLVER_LOCK_MS, withInvoiceLock } from './lock';

export interface IngestInput {
  issueKey: string;
  /** The request's reporter (read by the adapter from Jira), or null when it has none. */
  reporterAccountId: string | null;
  csv: string;
  source: InvoiceSource;
  actor: Actor;
}

export type IngestFailure = 'TOO_LARGE' | 'NO_VENDOR' | 'FILE_REFUSED' | 'NO_LINES' | 'NO_SOW' | 'OTHER_ISSUE' | 'LOCKED' | 'REFUSED' | 'BUSY';

export type IngestResult =
  | {
      ok: true;
      invoiceId: string;
      invoiceNumber: string;
      state: InvoiceState;
      lineCount: number;
      invoicedCents: Cents;
      skipped: SkippedRow[];
      warnings: ImportWarning[];
      unchanged: boolean;
      queued: boolean;
      gateMessage?: string;
    }
  | { ok: false; code: IngestFailure; message: string; skipped?: SkippedRow[]; warnings?: ImportWarning[] };

export function utf8Bytes(s: string): number {
  return Buffer.byteLength(s, 'utf8');
}

export async function ingestInvoice(ports: Ports, input: IngestInput): Promise<IngestResult> {
  const { repo, clock, queue } = ports;
  if (utf8Bytes(input.csv) > MAX_BYTES) {
    return { ok: false, code: 'TOO_LARGE', message: `The file is larger than ${MAX_BYTES / 1024} KB. Split it into smaller invoices.` };
  }
  const vendor = input.reporterAccountId ? await repo.vendorForContact(input.reporterAccountId) : null;
  if (!vendor) {
    return { ok: false, code: 'NO_VENDOR', message: 'The reporter of this request is not a contact of any vendor, so the invoice cannot be attributed.' };
  }

  const now = clock.now();
  const parsed = parseInvoiceCsv(input.csv, { maxLines: MAX_LINES, maxBytes: MAX_BYTES, vendorId: vendor.id, submittedAt: now });
  if (!parsed.header) {
    return {
      ok: false,
      code: 'FILE_REFUSED',
      message: parsed.warnings[0]?.message ?? 'The file could not be read as an invoice.',
      skipped: parsed.skipped,
      warnings: parsed.warnings,
    };
  }
  if (parsed.lines.length === 0) {
    return { ok: false, code: 'NO_LINES', message: 'No line of the file could be read.', skipped: parsed.skipped, warnings: parsed.warnings };
  }
  const header = parsed.header;
  const sow = await repo.activeSow(vendor.id, header.periodEnd);
  if (!sow) {
    return { ok: false, code: 'NO_SOW', message: `${vendor.name} has no statement of work active on ${header.periodEnd}.`, skipped: parsed.skipped, warnings: parsed.warnings };
  }

  const id = makeInvoiceId(vendor.id, header.invoiceNumber);
  if (id !== header.invoiceId) throw new Error('ingestInvoice: parser and ids disagree on the invoice id');
  const sha = sha256Hex(input.csv);
  const invoicedCents = sumCents(parsed.lines.map((l) => l.invoicedCents));

  const locked = await withInvoiceLock(ports, id, RESOLVER_LOCK_MS, async (): Promise<IngestResult> => {
    const existing = await repo.getInvoiceRow(id);
    if (existing?.issueKey && existing.issueKey !== input.issueKey) {
      return { ok: false, code: 'OTHER_ISSUE', message: `Invoice ${header.invoiceNumber} is already on ${existing.issueKey}.` };
    }
    if (existing && existing.csvSha256 === sha) {
      let queued = false;
      if (existing.state === 'RECEIVED' || existing.state === 'MATCH_FAILED') {
        await queue.push('match-q', { invoiceId: id });
        queued = true;
      }
      return {
        ok: true, invoiceId: id, invoiceNumber: header.invoiceNumber, state: existing.state, lineCount: existing.linesTotal,
        invoicedCents, skipped: parsed.skipped, warnings: parsed.warnings, unchanged: true, queued,
      };
    }
    if (existing) {
      const snap = await repo.getInvoice(id);
      const moved = (snap?.lines ?? []).some((l) => l.releasedCents > 0 || l.creditedCents > 0 || l.contest !== undefined);
      if (moved || existing.state === 'CLOSED') {
        return {
          ok: false,
          code: 'LOCKED',
          message: `Invoice ${header.invoiceNumber} already has released, credited or contested lines, so its lines cannot be replaced. Submit a new invoice number.`,
        };
      }
    }

    const lines = parsed.lines.map(pendingLine);
    const others = (await repo.listVendorInvoices(vendor.id)).filter((s) => s.header.invoiceId !== id);
    const gate = evaluateGate('SUBMIT', { header, state: 'DRAFT', lines }, computeArrears(vendor.id, others));
    const moved = applyInvoiceEvent('DRAFT', { type: 'SUBMIT', gate });
    if (!moved.ok) return { ok: false, code: 'REFUSED', message: moved.refusal.message };

    await repo.appendAudit({
      id: hashId([id, 'INVOICE_SUBMITTED', sha], 40),
      at: now,
      actor: input.actor.accountId,
      actorType: input.actor.type,
      invoiceId: id,
      event: 'INVOICE_SUBMITTED',
      detail: { source: input.source, issueKey: input.issueKey, lines: lines.length, skipped: parsed.skipped.length, state: moved.state, gate: gate.code, replaced: !!existing },
    });
    await repo.saveSource(id, input.csv, parsed.skipped);
    await repo.replaceLines(id, lines);
    const row: InvoiceRow = {
      header,
      state: moved.state,
      sowId: sow.sow.id,
      issueKey: input.issueKey,
      source: input.source,
      csvSha256: sha,
      matchSeq: existing?.matchSeq ?? 0,
      linesTotal: lines.length,
      linesDone: 0,
      createdBy: input.actor.accountId,
      matchedAt: null,
      closedAt: null,
      demo: vendor.demo,
    };
    await repo.saveInvoiceRow(row);
    let queued = false;
    if (moved.state === 'RECEIVED') {
      await queue.push('match-q', { invoiceId: id });
      queued = true;
    }
    const result: IngestResult = {
      ok: true, invoiceId: id, invoiceNumber: header.invoiceNumber, state: moved.state, lineCount: lines.length, invoicedCents,
      skipped: parsed.skipped, warnings: parsed.warnings, unchanged: false, queued,
    };
    if (!gate.allowed) result.gateMessage = gate.message;
    return result;
  });
  return locked.busy ? { ok: false, code: 'BUSY', message: 'This invoice is being updated. Try again in a few seconds.' } : locked.value;
}
