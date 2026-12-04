// Rule registry. Order here is the order verdicts are produced in.
import type { Rule, RuleId } from '../types';
import { acceptanceNotMet } from './acceptanceNotMet';
import { acceptedBeforePeriod } from './acceptedBeforePeriod';
import { billedTwice } from './billedTwice';
import { capOverrun } from './capOverrun';
import { lateEvidence } from './lateEvidence';
import { noFootprint } from './noFootprint';
import { notOnRoster } from './notOnRoster';
import { outOfScope } from './outOfScope';
import { rateDrift } from './rateDrift';

export const RULES: ReadonlyArray<{ id: RuleId; rule: Rule }> = [
  { id: 'BILLED_TWICE', rule: billedTwice },
  { id: 'NOT_ON_ROSTER', rule: notOnRoster },
  { id: 'RATE_DRIFT', rule: rateDrift },
  { id: 'OUT_OF_SCOPE', rule: outOfScope },
  { id: 'CAP_OVERRUN', rule: capOverrun },
  { id: 'LATE_EVIDENCE', rule: lateEvidence },
  { id: 'ACCEPTANCE_NOT_MET', rule: acceptanceNotMet },
  { id: 'ACCEPTED_BEFORE_PERIOD', rule: acceptedBeforePeriod },
  { id: 'NO_FOOTPRINT', rule: noFootprint },
];

export const ALL_RULE_IDS: readonly RuleId[] = RULES.map((r) => r.id);

/** Every rule except ACCEPTED_BEFORE_PERIOD, which is on only when realSiteRules is true. */
export function defaultEnabledRules(realSiteRules: boolean): ReadonlySet<RuleId> {
  return new Set(ALL_RULE_IDS.filter((id) => realSiteRules || id !== 'ACCEPTED_BEFORE_PERIOD'));
}

export {
  acceptanceNotMet,
  acceptedBeforePeriod,
  billedTwice,
  capOverrun,
  lateEvidence,
  noFootprint,
  notOnRoster,
  outOfScope,
  rateDrift,
};
