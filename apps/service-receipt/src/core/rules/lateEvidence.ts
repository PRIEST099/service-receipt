// Rule LATE_EVIDENCE. See the rule table in ARCHITECTURE.md section 3.
// Fires when a backing worklog (same person and ticket, started inside the period) has created later
// than min(submittedAt, end of day of periodEnd + graceDays). PARTIAL, mulRate(late minutes, billed rate)
// capped at invoiced.
// Returns null when not applicable, including when 'LATE_EVIDENCE' is not in ctx.enabled.
// Not applicable: milestone lines, a line without person, ticket or rate, or a ticket with no evidence
// (OUT_OF_SCOPE reports that). Instants are compared as UTC milliseconds; "later" is strict.
// Fails closed on instants it cannot read (REV-14): a worklog by the person on the ticket whose
// `started` does not parse is treated as backing, and a backing worklog whose `created` does not
// parse is treated as late, so malformed adapter data flags the line instead of clearing it.
import { howMatched, MATCHED_BY_TEXT, methodOf, rosterMatch } from '../attribution';
import { cents, formatCents, mulRate } from '../money';
import type { EvidenceRef, InvoiceLine, Rule, RuleContext, Verdict } from '../types';
import { endOfDay, evidenceCutoffMs, startOfDay } from './evidenceCutoff';

const iso = (ms: number): string => new Date(ms).toISOString();

export const lateEvidence: Rule = (line: InvoiceLine, ctx: RuleContext): Verdict | null => {
  if (!ctx.enabled.has('LATE_EVIDENCE')) return null;
  if (line.kind !== 'TM' || line.personKey === undefined || line.ticketKey === undefined || line.rateCents === undefined) {
    return null;
  }
  const key = line.ticketKey.trim().toUpperCase();
  const ticket = ctx.tickets[key] ?? ctx.tickets[line.ticketKey];
  if (ticket === undefined || !ticket.exists) return null;

  const inv = ctx.invoice;
  const from = startOfDay(inv.periodStart);
  const to = endOfDay(inv.periodEnd);
  if (Number.isNaN(from) || Number.isNaN(to)) return null; // unusable period
  const cutoff = evidenceCutoffMs(inv, ctx.sow.graceDays);

  const backing = ticket.worklogs.filter((w) => {
    if (w.personKey !== line.personKey) return false;
    const started = Date.parse(w.started);
    return Number.isNaN(started) || (started >= from && started <= to);
  });
  const late = backing.filter((w) => {
    const created = Date.parse(w.created);
    return Number.isNaN(created) || created > cutoff;
  });

  const roster = rosterMatch(ctx.sow, line.personKey);
  const cutoffLabel = `cutoff ${iso(cutoff)} (earlier of submission and ${ctx.sow.graceDays} grace day(s) after ${inv.periodEnd})`;
  const ticketRef: EvidenceRef = { type: 'ticket', ref: key, label: `Ticket ${key}` };

  if (late.length === 0) {
    return {
      rule: 'LATE_EVIDENCE',
      status: 'SUPPORTED',
      atIssueCents: cents(0),
      message: `${backing.length} backing worklog(s) by ${line.personKey} (${howMatched(backing, roster)}), all recorded before the ${cutoffLabel}.`,
      evidence: [ticketRef],
    };
  }

  const lateMinutes = late.reduce((sum, w) => sum + w.minutes, 0);
  const amount = Math.min(line.invoicedCents, mulRate(lateMinutes, line.rateCents));
  return {
    rule: 'LATE_EVIDENCE',
    status: 'PARTIAL',
    atIssueCents: cents(amount),
    message: `${lateMinutes} minute(s) of worklog by ${line.personKey} (${howMatched(late, roster)}) were recorded after the ${cutoffLabel}; ${formatCents(cents(amount))} at issue.`,
    evidence: [
      ...late.map(
        (w): EvidenceRef => ({
          type: 'worklog',
          ref: `${key}/worklog/${w.personKey}/${w.started}`,
          label: `${w.minutes} min started ${w.started}, recorded ${w.created} (${MATCHED_BY_TEXT[methodOf(w, roster)]})`,
        }),
      ),
      ticketRef,
    ],
  };
};
