// Rule CAP_OVERRUN. See the rule table in ARCHITECTURE.md section 3.
// Fires when ledger total + prior lines + this line exceeds the SOW cap. PARTIAL for the excess on the
// crossing line, UNSUPPORTED (full) after it.
// Returns null when not applicable, including when 'CAP_OVERRUN' is not in ctx.enabled.
// The ledger total skips rows of this invoice (as billedTwice does), so a re-import does not count
// its own released money twice. Prior lines count at their invoiced amount whatever their verdicts.
// Reaching the cap exactly is allowed; a zero-amount line never crosses it.
import { cents, formatCents, sumCents } from '../money';
import type { EvidenceRef, InvoiceLine, Rule, RuleContext, Verdict } from '../types';

export const capOverrun: Rule = (line: InvoiceLine, ctx: RuleContext): Verdict | null => {
  if (!ctx.enabled.has('CAP_OVERRUN')) return null;

  const cap = ctx.sow.capCents;
  const paid = sumCents(ctx.ledger.filter((r) => r.invoiceId !== ctx.invoice.invoiceId).map((r) => r.paidCents));
  const prior = sumCents(ctx.priorLines.map((l) => l.invoicedCents));
  const before = sumCents([paid, prior]);
  const after = sumCents([before, line.invoicedCents]);

  const evidence: EvidenceRef[] = [
    { type: 'sow', ref: `${ctx.sow.id}#cap`, label: `SOW cap ${formatCents(cap)}` },
    {
      type: 'ledgerLine',
      ref: `${ctx.sow.id}#ledger-total`,
      label: `Paid before this invoice ${formatCents(paid)}; earlier lines of this invoice ${formatCents(prior)}`,
    },
  ];

  if (after <= cap || line.invoicedCents === 0) {
    return {
      rule: 'CAP_OVERRUN',
      status: 'SUPPORTED',
      atIssueCents: cents(0),
      message: `Running total ${formatCents(after)} is within the cap of ${formatCents(cap)}.`,
      evidence,
    };
  }
  if (before >= cap) {
    return {
      rule: 'CAP_OVERRUN',
      status: 'UNSUPPORTED',
      atIssueCents: line.invoicedCents,
      message: `The cap of ${formatCents(cap)} was already reached before this line (${formatCents(before)}).`,
      evidence,
    };
  }
  return {
    rule: 'CAP_OVERRUN',
    status: 'PARTIAL',
    atIssueCents: cents(after - cap),
    message: `This line takes the running total to ${formatCents(after)}, ${formatCents(cents(after - cap))} over the cap of ${formatCents(cap)}.`,
    evidence,
  };
};
