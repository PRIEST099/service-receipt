// The judge-path event script (ARCHITECTURE.md section 1) as data, for `npm run demo` and the
// generated JUDGES.md (M6). test/golden/script.ts keeps its own normative copy of the table and
// a test asserts the two are equal, so neither can drift on its own (DECISIONS.md INT-2).
// PURE: data only.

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

export const SCRIPT_INVOICED_CENTS = 8_640_000; // $86,400

export const EVENT_SCRIPT: readonly ScriptStep[] = [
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

/**
 * The figures the judge path (ARCHITECTURE.md section 1, steps 3 to 7) states in prose, as the
 * engine must produce them. `judgePath(replay)` in replay.ts extracts the same shape from a run.
 */
export interface JudgePathFigures {
  /** Step 3: "34 lines colour: 30 clean, 4 flagged, $86,400 invoiced". */
  lineCount: number;
  cleanLines: number;
  flaggedLineNos: number[];
  invoicedCents: number;
  /** Step 4: "Release undisputed: $77,280". */
  firstReleaseCents: number;
  /** Step 5: "Line 17: $4,800, with a link to the October line". */
  line17Cents: number;
  line17LinksEarlierInvoiceLine: boolean;
  /** Step 6: "line 34 ($2,400) flips to payable". */
  line34Cents: number;
  line34PayableAfterRecheck: boolean;
  /** Step 7: short-pay refused until the October contest is answered. */
  shortPayRefusedWith: string | null;
  shortPayAllowedAfterAnswer: boolean;
  /** "line 9 is conceded after Fair-Pay ($1,440)"; Fair-Pay showed at least one item first. */
  line9FairPayItems: number;
  line9ConcededCents: number;
  /** "the vendor wins line 30 ($480)". */
  line30WonCents: number;
  /** "short-pay credits line 17". */
  line17CreditedCents: number;
  /** "Release undisputed is pressed again" (lines 34, 9, 30). */
  secondReleaseCents: number;
  /** "End: paid $81,600, credited $4,800, Close invoice allowed". */
  paidCents: number;
  creditedCents: number;
  closeAllowed: boolean;
}

/** What the architecture's judge path says, in integer cents. */
export const JUDGE_PATH_EXPECTED: JudgePathFigures = {
  lineCount: 34,
  cleanLines: 30,
  flaggedLineNos: [9, 17, 30, 34],
  invoicedCents: 8_640_000,
  firstReleaseCents: 7_728_000,
  line17Cents: 480_000,
  line17LinksEarlierInvoiceLine: true,
  line34Cents: 240_000,
  line34PayableAfterRecheck: true,
  shortPayRefusedWith: 'BUYER_ARREARS',
  shortPayAllowedAfterAnswer: true,
  line9FairPayItems: 2,
  line9ConcededCents: 144_000,
  line30WonCents: 48_000,
  line17CreditedCents: 480_000,
  secondReleaseCents: 432_000,
  paidCents: 8_160_000,
  creditedCents: 480_000,
  closeAllowed: true,
};
