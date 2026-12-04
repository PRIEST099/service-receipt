// The normative event script (ARCHITECTURE.md section 1). golden/demo34 replays these steps
// against demoFixture(DEMO_TEST_ANCHOR) and asserts the four November-invoice totals after each.
// JUDGES.md (M6) is generated from this same list. FROZEN: change it only together with the
// architecture table.

export type ScriptStepId = '3' | '4' | '6' | '7a' | '7b' | '7c' | '7d' | '7e' | '7f';

export interface ScriptStep {
  step: ScriptStepId;
  /** Human description of the events, as in the architecture table. */
  events: string;
  /** November-invoice totals after the step, in integer cents. */
  releasedCents: number;
  heldCents: number;
  disputedCents: number;
  creditedCents: number;
}

export const INVOICED_CENTS = 8_640_000; // $86,400

export const DEMO_SCRIPT: readonly ScriptStep[] = [
  { step: '3', events: 'MATCHED x34: 30 CLEAN, 4 FLAGGED', releasedCents: 0, heldCents: 8_640_000, disputedCents: 912_000, creditedCents: 0 },
  { step: '4', events: 'RELEASE', releasedCents: 7_728_000, heldCents: 912_000, disputedCents: 912_000, creditedCents: 0 },
  { step: '6', events: 'three bugs closed, RECHECK: line 34 CLEAN (payable, not yet paid)', releasedCents: 7_728_000, heldCents: 912_000, disputedCents: 672_000, creditedCents: 0 },
  { step: '7a', events: 'SHORT_PAY refused with BUYER_ARREARS; buyer answers the October contest', releasedCents: 7_728_000, heldCents: 912_000, disputedCents: 672_000, creditedCents: 0 },
  { step: '7b', events: 'CONCEDE line 9', releasedCents: 7_728_000, heldCents: 912_000, disputedCents: 528_000, creditedCents: 0 },
  { step: '7c', events: 'CONTEST line 30 (simulated vendor), then UPHOLD', releasedCents: 7_728_000, heldCents: 912_000, disputedCents: 480_000, creditedCents: 0 },
  { step: '7d', events: 'SHORT_PAY: line 17 SETTLED', releasedCents: 7_728_000, heldCents: 432_000, disputedCents: 0, creditedCents: 480_000 },
  { step: '7e', events: 'RELEASE (lines 34, 9, 30)', releasedCents: 8_160_000, heldCents: 0, disputedCents: 0, creditedCents: 480_000 },
  { step: '7f', events: 'CLOSE allowed', releasedCents: 8_160_000, heldCents: 0, disputedCents: 0, creditedCents: 480_000 },
];
