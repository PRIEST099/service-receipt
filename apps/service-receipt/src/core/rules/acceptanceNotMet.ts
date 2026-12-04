// Rule ACCEPTANCE_NOT_MET. See the rule table in ARCHITECTURE.md section 3.
// Fires when counts[milestoneId] fails the milestone comparator, or is null (JQL error or > 1,000
// matches). PARTIAL, full fee.
// Returns null when not applicable, including when 'ACCEPTANCE_NOT_MET' is not in ctx.enabled.
// "Full fee" is the line's invoiced amount. A count that is absent from ctx.counts is treated like
// null, and a milestone that is not in the SOW cannot be accepted, so both fire.
// Fee cap (REV-5): a milestone line invoiced above the SOW's Milestone.feeCents fires PARTIAL with
// `invoiced - fee` at issue even when acceptance is met; when acceptance fails, the whole invoiced
// amount is already at issue, which covers the excess.
import { cents, formatCents } from '../money';
import type { EvidenceRef, InvoiceLine, Milestone, Rule, RuleContext, Verdict } from '../types';

function passes(count: number, m: Milestone): boolean {
  switch (m.comparator) {
    case '<=':
      return count <= m.threshold;
    case '>=':
      return count >= m.threshold;
    case '=':
      return count === m.threshold;
  }
}

export const acceptanceNotMet: Rule = (line: InvoiceLine, ctx: RuleContext): Verdict | null => {
  if (!ctx.enabled.has('ACCEPTANCE_NOT_MET')) return null;
  if (line.kind !== 'MILESTONE' || line.milestoneId === undefined) return null;

  const id = line.milestoneId;
  const fire = (message: string, evidence: EvidenceRef[]): Verdict => ({
    rule: 'ACCEPTANCE_NOT_MET',
    status: 'PARTIAL',
    atIssueCents: line.invoicedCents,
    message,
    evidence,
  });

  const milestone = ctx.sow.milestones.find((m) => m.id === id);
  // The fee only caps when it is a usable amount; a broken SOW row must not crash the match.
  const fee = milestone !== undefined && Number.isSafeInteger(milestone.feeCents) && milestone.feeCents >= 0 ? milestone.feeCents : undefined;
  if (milestone === undefined) {
    return fire(`Milestone ${id} is not in the SOW, so it has no acceptance test.`, [
      { type: 'sow', ref: `${ctx.sow.id}#milestones`, label: `SOW ${ctx.sow.id} has no milestone ${id}` },
    ]);
  }

  const sowRef: EvidenceRef = {
    type: 'sow',
    ref: `${ctx.sow.id}#milestones/${id}`,
    label: `Accepted when the count is ${milestone.comparator} ${milestone.threshold}`,
  };
  const count = Object.prototype.hasOwnProperty.call(ctx.counts, id) ? ctx.counts[id] : undefined;
  if (count === null || count === undefined) {
    return fire(`The acceptance query for ${id} could not be counted (query error or more than 1,000 matches).`, [
      { type: 'jqlCount', ref: milestone.jql, label: 'Not counted' },
      sowRef,
    ]);
  }

  const evidence: EvidenceRef[] = [{ type: 'jqlCount', ref: milestone.jql, label: `${count} matching issue(s)` }, sowRef];
  if (passes(count, milestone)) {
    if (fee !== undefined && line.invoicedCents > fee) {
      const excess = cents(line.invoicedCents - fee);
      return {
        rule: 'ACCEPTANCE_NOT_MET',
        status: 'PARTIAL',
        atIssueCents: excess,
        message: `Acceptance met (${count} ${milestone.comparator} ${milestone.threshold}), but ${formatCents(line.invoicedCents)} is billed for a milestone whose SOW fee is ${formatCents(fee)}; ${formatCents(excess)} is above the fee.`,
        evidence: [...evidence, { type: 'sow', ref: `${ctx.sow.id}#milestones/${id}/fee`, label: `SOW fee ${formatCents(fee)}` }],
      };
    }
    return {
      rule: 'ACCEPTANCE_NOT_MET',
      status: 'SUPPORTED',
      atIssueCents: cents(0),
      message: `Acceptance met: ${count} ${milestone.comparator} ${milestone.threshold}.`,
      evidence,
    };
  }
  return fire(`Acceptance not met: ${count} is not ${milestone.comparator} ${milestone.threshold}.`, evidence);
};
