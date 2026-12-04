// Rule ACCEPTED_BEFORE_PERIOD. See the rule table in ARCHITECTURE.md section 3.
// Fires when the ticket was resolved before the period and not reopened in it. Off unless
// realSiteRules (see defaultEnabledRules). UNSUPPORTED, full amount.
// Returns null when not applicable, including when 'ACCEPTED_BEFORE_PERIOD' is not in ctx.enabled.
// "Before the period": resolvedAt strictly earlier than periodStart 00:00:00.000Z. Not applicable to
// milestone lines, lines without a ticket, or tickets with no evidence (OUT_OF_SCOPE reports those).
import { cents } from '../money';
import type { EvidenceRef, InvoiceLine, Rule, RuleContext, Verdict } from '../types';

export const acceptedBeforePeriod: Rule = (line: InvoiceLine, ctx: RuleContext): Verdict | null => {
  if (!ctx.enabled.has('ACCEPTED_BEFORE_PERIOD')) return null;
  if (line.kind !== 'TM' || line.ticketKey === undefined) return null;
  const key = line.ticketKey.trim().toUpperCase();
  const ticket = ctx.tickets[key] ?? ctx.tickets[line.ticketKey];
  if (ticket === undefined || !ticket.exists) return null;

  const periodStart = Date.parse(`${ctx.invoice.periodStart}T00:00:00.000Z`);
  const resolved = ticket.resolvedAt === undefined ? NaN : Date.parse(ticket.resolvedAt);
  const ref: EvidenceRef = {
    type: 'ticket',
    ref: key,
    label:
      ticket.resolvedAt === undefined
        ? `Ticket ${key} is unresolved`
        : `Ticket ${key} resolved ${ticket.resolvedAt}${ticket.reopenedInPeriod ? ', reopened in the period' : ''}`,
  };

  const before = !Number.isNaN(resolved) && !Number.isNaN(periodStart) && resolved < periodStart;
  if (!before || ticket.reopenedInPeriod) {
    return {
      rule: 'ACCEPTED_BEFORE_PERIOD',
      status: 'SUPPORTED',
      atIssueCents: cents(0),
      message: before
        ? `${key} was resolved before the period but reopened in it.`
        : `${key} was not resolved before ${ctx.invoice.periodStart}.`,
      evidence: [ref],
    };
  }
  return {
    rule: 'ACCEPTED_BEFORE_PERIOD',
    status: 'UNSUPPORTED',
    atIssueCents: line.invoicedCents,
    message: `${key} was resolved on ${ticket.resolvedAt}, before the period began on ${ctx.invoice.periodStart}, and not reopened.`,
    evidence: [ref],
  };
};
