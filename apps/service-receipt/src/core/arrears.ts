// Arrears: who owes the other side an answer.
import type { ArrearsState, InvoiceSnapshot, LineRecord, OpenItem } from './types';

/**
 * Over all of this vendor's invoices (no ordering filter here; evaluateGate applies the
 * submission-order filter for SUBMIT, REV-3):
 * vendorOwes = FLAGGED lines; buyerOwes = lines with an OPEN contest. A REJECTED line is
 * nobody's arrears, and neither is a SETTLED line (the line machine never settles a line whose
 * contest is open, REV-1; skipping it here keeps stale data from blocking forever). Invoices of
 * other vendors are ignored.
 *
 * `since` is the invoice's `submittedAt` for a vendor item and the contest's `openedAt` for a
 * buyer item. Items keep the order of `invoices` and of their lines.
 */
export function computeArrears(vendorId: string, invoices: InvoiceSnapshot[]): ArrearsState {
  const vendorOwes: OpenItem[] = [];
  const buyerOwes: OpenItem[] = [];
  for (const snap of invoices) {
    if (snap.header.vendorId !== vendorId) continue;
    for (const line of snap.lines) {
      if (line.state === 'FLAGGED') {
        vendorOwes.push(openItem(snap, line, snap.header.submittedAt));
      }
      if (line.contest?.state === 'OPEN' && line.state !== 'SETTLED') {
        buyerOwes.push(openItem(snap, line, line.contest.openedAt));
      }
    }
  }
  return { vendorOwes, buyerOwes };
}

/** One open item for a line of `snap`. Exported for the gates (OPEN_CONTEST, OPEN_FAIR_PAY). */
export function openItem(snap: InvoiceSnapshot, line: LineRecord, since: string): OpenItem {
  return {
    invoiceId: snap.header.invoiceId,
    invoiceNumber: snap.header.invoiceNumber,
    periodEnd: snap.header.periodEnd,
    lineId: line.id,
    lineNo: line.lineNo,
    since,
    invoiceSubmittedAt: snap.header.submittedAt,
  };
}
