// Rule NO_FOOTPRINT. See the rule table in ARCHITECTURE.md section 3.
// Fires when the ticket has no assignee, comment, transition or worklog footprint by the person.
// PARTIAL only (never UNSUPPORTED), full amount, message asks the vendor.
// Returns null when not applicable, including when 'NO_FOOTPRINT' is not in ctx.enabled.
// A footprint counts whenever it was made up to the evidence cutoff, min(submittedAt, end of
// periodEnd + graceDays), the same instant lateEvidence uses; a worklog by the person in
// ticket.worklogs counts when it was *created* by then (REV-2, superseding RMF-11's "any time").
// Evidence made after the cutoff cannot clear the flag on a RECHECK: the vendor answers a
// NO_FOOTPRINT line by contesting it, not by adding a comment after the fact. An instant that does
// not parse does not count. Not applicable to milestone lines, lines without person or ticket, or
// tickets with no evidence (OUT_OF_SCOPE reports those).
import { howMatched, lookedFor, MATCHED_BY_TEXT, methodOf, rosterMatch } from '../attribution';
import { cents } from '../money';
import type { EvidenceRef, InvoiceLine, Rule, RuleContext, Verdict } from '../types';
import { evidenceCutoffMs } from './evidenceCutoff';

export const noFootprint: Rule = (line: InvoiceLine, ctx: RuleContext): Verdict | null => {
  if (!ctx.enabled.has('NO_FOOTPRINT')) return null;
  if (line.kind !== 'TM' || line.personKey === undefined || line.ticketKey === undefined) return null;
  const key = line.ticketKey.trim().toUpperCase();
  const ticket = ctx.tickets[key] ?? ctx.tickets[line.ticketKey];
  if (ticket === undefined || !ticket.exists) return null;

  const person = line.personKey;
  const roster = rosterMatch(ctx.sow, person);
  const cutoff = evidenceCutoffMs(ctx.invoice, ctx.sow.graceDays);
  const inTime = (instant: string): boolean => {
    const ms = Date.parse(instant);
    return !Number.isNaN(ms) && !Number.isNaN(cutoff) && ms <= cutoff;
  };
  const prints = ticket.footprints.filter((f) => f.personKey === person && inTime(f.at));
  const logs = ticket.worklogs.filter((w) => w.personKey === person && inTime(w.created));
  const marks: EvidenceRef[] = [
    ...prints.map((f): EvidenceRef => ({
      type: f.kind === 'worklog' ? 'worklog' : f.kind === 'comment' ? 'comment' : 'ticket',
      ref: `${key}/${f.kind}/${person}/${f.at}`,
      label: `${person}: ${f.kind} at ${f.at} (${MATCHED_BY_TEXT[methodOf(f, roster)]})`,
    })),
    ...logs.map((w): EvidenceRef => ({
      type: 'worklog',
      ref: `${key}/worklog/${person}/${w.started}`,
      label: `${person}: worklog of ${w.minutes} min started ${w.started} (${MATCHED_BY_TEXT[methodOf(w, roster)]})`,
    })),
  ];
  const ticketRef: EvidenceRef = { type: 'ticket', ref: key, label: `Ticket ${key}` };

  if (marks.length > 0) {
    return {
      rule: 'NO_FOOTPRINT',
      status: 'SUPPORTED',
      atIssueCents: cents(0),
      message: `${person} left ${marks.length} footprint(s) on ${key} (${howMatched([...prints, ...logs], roster)}).`,
      evidence: [ticketRef, ...marks],
    };
  }
  return {
    rule: 'NO_FOOTPRINT',
    status: 'PARTIAL',
    atIssueCents: line.invoicedCents,
    message: `${person} left no assignee, comment, transition or worklog on ${key} before the invoice was submitted (${lookedFor(roster)}). Ask the vendor what the work was.`,
    evidence: [ticketRef],
  };
};
