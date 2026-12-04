// Trap suite skeleton (ARCHITECTURE.md section 3 test matrix, traps/T01..T20).
// Each trap is test/traps/Tnn.csv plus its entry in expected.json. The trap package fills
// both and writes test/traps/traps.test.ts; this file only fixes the shape and the list.
import type { RuleId, SkipReason, VerdictStatus } from '../../src/core/types';

export interface TrapLineExpectation {
  lineNo: number;
  status: VerdictStatus;
  /** Rules that must produce a non-SUPPORTED verdict on this line (exact set). */
  rules: RuleId[];
  disputedCents: number;
}

export interface TrapExpectation {
  id: string;
  title: string;
  csv: string;
  /** null until the trap package fills it; the trap test fails on a null entry. */
  expect: {
    skipped: { row: number; reason: SkipReason }[];
    lines: TrapLineExpectation[];
  } | null;
}

export const TRAP_TITLES: readonly [string, string][] = [
  ['T01', 'same ticket, two people'],
  ['T02', 'adjacent periods'],
  ['T03', 'partial period overlap'],
  ['T04', 'rate equal to card'],
  ['T05', 'role typo'],
  ['T06', 'reopened old ticket'],
  ['T07', 'milestone at threshold'],
  ['T08', 'cap exactly reached'],
  ['T09', 'worklog created in the submit second'],
  ['T10', 'grace-day edge'],
  ['T11', 'zero-hour line'],
  ['T12', 'unknown ticket'],
  ['T13', 'lowercase key'],
  ['T14', 'duplicate inside one invoice'],
  ['T15', 'negative line'],
  ['T16', 'two milestones on one JQL'],
  ['T17', 'roster start after period'],
  ['T18', '200 lines'],
  ['T19', 'currency symbol'],
  ['T20', 'resubmission after credit'],
];
