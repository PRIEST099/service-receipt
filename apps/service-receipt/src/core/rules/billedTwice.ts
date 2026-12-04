// Rule BILLED_TWICE. See the rule table in ARCHITECTURE.md section 3.
// Fires when a ledger row from a different invoice, or an earlier line of this invoice (lower lineNo),
// has the same person+ticket with an overlapping period, or the same milestone. Ledger rows carrying
// this invoiceId are ignored, so a re-import never flags itself. UNSUPPORTED, full amount.
// Returns null when not applicable, including when 'BILLED_TWICE' is not in ctx.enabled.
import { cents } from '../money';
import type { EvidenceRef, InvoiceLine, IsoDate, Rule, RuleContext, Verdict } from '../types';

/** Kept for callers written before INT-1: `invoiceLines` is now a field of RuleContext. */
export type InvoiceLinesContext = Pick<RuleContext, 'invoiceLines'>;

const upper = (s: string | undefined): string | undefined => (s === undefined ? undefined : s.trim().toUpperCase());

/** Inclusive calendar-day overlap; YYYY-MM-DD strings compare in date order. */
function overlaps(aStart: IsoDate, aEnd: IsoDate, bStart: IsoDate, bEnd: IsoDate): boolean {
  return aStart <= bEnd && bStart <= aEnd;
}

function sameWork(line: InvoiceLine, other: { personKey?: string; ticketKey?: string; milestoneId?: string }): boolean {
  if (line.kind === 'MILESTONE') {
    return line.milestoneId !== undefined && other.milestoneId === line.milestoneId;
  }
  return (
    line.personKey !== undefined &&
    line.ticketKey !== undefined &&
    other.personKey === line.personKey &&
    upper(other.ticketKey) === upper(line.ticketKey)
  );
}

export const billedTwice: Rule = (line: InvoiceLine, ctx: RuleContext): Verdict | null => {
  if (!ctx.enabled.has('BILLED_TWICE')) return null;
  if (line.kind === 'MILESTONE' ? line.milestoneId === undefined : line.personKey === undefined || line.ticketKey === undefined) {
    return null;
  }

  const inv = ctx.invoice;
  const what = line.kind === 'MILESTONE' ? `milestone ${line.milestoneId}` : `${line.personKey} on ${upper(line.ticketKey)}`;
  const evidence: EvidenceRef[] = [];

  for (const row of ctx.ledger) {
    if (row.invoiceId === inv.invoiceId) continue; // a re-import never flags itself
    if (!sameWork(line, row)) continue;
    // Person+ticket needs an overlapping period; the same milestone is billed twice regardless.
    if (line.kind !== 'MILESTONE' && !overlaps(row.periodStart, row.periodEnd, inv.periodStart, inv.periodEnd)) continue;
    evidence.push({
      type: 'ledgerLine',
      ref: row.lineId,
      label: `Already paid on invoice ${row.invoiceId} for ${row.periodStart} to ${row.periodEnd}`,
    });
  }

  // matchInvoice supplies every line, so "earlier" means lower lineNo whatever the order (D-008).
  const candidates = ctx.invoiceLines ?? ctx.priorLines;
  const earlier = candidates
    .filter((o) => o.id !== line.id && o.lineNo < line.lineNo && o.kind === line.kind && sameWork(line, o))
    .sort((a, b) => a.lineNo - b.lineNo);
  for (const o of earlier) {
    evidence.push({ type: 'ledgerLine', ref: o.id, label: `Also billed on line ${o.lineNo} of this invoice` });
  }

  const ticketRef: EvidenceRef[] =
    line.kind === 'TM' && line.ticketKey !== undefined
      ? [{ type: 'ticket', ref: upper(line.ticketKey)!, label: `Ticket ${upper(line.ticketKey)}` }]
      : [];

  if (evidence.length === 0) {
    return {
      rule: 'BILLED_TWICE',
      status: 'SUPPORTED',
      atIssueCents: cents(0),
      message: `No earlier billing found for ${what}.`,
      evidence: ticketRef,
    };
  }
  return {
    rule: 'BILLED_TWICE',
    status: 'UNSUPPORTED',
    atIssueCents: line.invoicedCents,
    message: `${what} was already billed (${evidence.length} earlier ${evidence.length === 1 ? 'entry' : 'entries'}).`,
    evidence: [...evidence, ...ticketRef],
  };
};
