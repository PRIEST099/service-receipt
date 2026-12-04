// Service Receipt core types. Source: ARCHITECTURE.md section 3 (with section 10 review notes).
// FROZEN for M1 work packages: a package that needs a change records it in DECISIONS.md and
// declares a local type in its own file instead of editing this one. The M1 integration applied
// the changes the packages recorded (DECISIONS.md INT-1): RuleContext.invoiceLines,
// CounterEvidenceInput.linkedPages with LinkedPage, and an optional instant on CONTEST.
// PURE: no imports from @forge/*, no clock, no I/O.

/** Integer number of cents. Never a float. Construct with `cents()` from money.ts. */
export type Cents = number & { __b: 'cents' };

/** 'YYYY-MM-DD', a UTC calendar day, inclusive at both ends of a period. */
export type IsoDate = string;

/** RFC 3339 UTC with 'Z', millisecond precision, e.g. '2026-11-30T23:59:59.999Z'. */
export type IsoInstant = string;

export type RuleId =
  | 'BILLED_TWICE'
  | 'NOT_ON_ROSTER'
  | 'RATE_DRIFT'
  | 'OUT_OF_SCOPE'
  | 'CAP_OVERRUN'
  | 'LATE_EVIDENCE'
  | 'ACCEPTANCE_NOT_MET'
  | 'ACCEPTED_BEFORE_PERIOD'
  | 'NO_FOOTPRINT';

export type VerdictStatus = 'SUPPORTED' | 'PARTIAL' | 'UNSUPPORTED';

export interface InvoiceHeader {
  invoiceId: string;
  vendorId: string;
  invoiceNumber: string;
  periodStart: IsoDate;
  periodEnd: IsoDate;
  submittedAt: IsoInstant;
}

export type LineKind = 'TM' | 'MILESTONE';

export interface InvoiceLine {
  id: string;
  lineNo: number;
  kind: LineKind;
  personKey?: string;
  role?: string;
  ticketKey?: string;
  milestoneId?: string;
  minutes?: number;
  rateCents?: Cents;
  invoicedCents: Cents;
  description: string;
}

export interface Sow {
  id: string;
  capCents: Cents;
  graceDays: number;
  scope: { projects: string[]; epics: string[] };
  rates: Record<string, Cents>;
  roster: RosterEntry[];
  milestones: Milestone[];
}

export interface Milestone {
  id: string;
  feeCents: Cents;
  jql: string;
  comparator: '<=' | '>=' | '=';
  threshold: number;
}

export interface LedgerEntry {
  invoiceId: string;
  lineId: string;
  ticketKey?: string;
  personKey?: string;
  milestoneId?: string;
  periodStart: IsoDate;
  periodEnd: IsoDate;
  paidCents: Cents;
}

/**
 * How the evidence adapter tied a Jira record to a roster person (DECISIONS.md ATTR-1):
 * 'account' = the record's author or assignee is the person's Atlassian account (real sites);
 * 'name'    = the person's alias appears in the text or a label (demo-seeded people only, who have
 *             no account). Absent on records built before ATTR-1; the rules then fall back to the
 *             roster entry (an account on the roster means 'account').
 */
export type MatchedBy = 'account' | 'name';

export interface Worklog {
  personKey: string;
  minutes: number;
  started: IsoInstant;
  created: IsoInstant;
  matchedBy?: MatchedBy;
}

export interface TicketEvidence {
  key: string;
  exists: boolean;
  projectKey: string;
  epicKey?: string;
  resolvedAt?: IsoInstant;
  reopenedInPeriod: boolean;
  footprints: Footprint[];
  worklogs: Worklog[];
}

export interface EvidenceRef {
  type: 'ticket' | 'worklog' | 'ledgerLine' | 'sow' | 'jqlCount' | 'pr' | 'comment' | 'page';
  ref: string;
  label: string;
}

export interface Verdict {
  rule: RuleId;
  status: VerdictStatus;
  atIssueCents: Cents;
  message: string;
  evidence: EvidenceRef[];
}

export interface RuleContext {
  invoice: InvoiceHeader;
  sow: Sow;
  ledger: LedgerEntry[];
  tickets: Record<string, TicketEvidence>;
  /** Keyed by milestoneId. null = could not be counted (JQL error or > 1,000 matches); never passes. */
  counts: Record<string, number | null>;
  /** Lines of this invoice that precede the current line in match order. */
  priorLines: InvoiceLine[];
  enabled: ReadonlySet<RuleId>;
  /**
   * Every line of the invoice, whatever the match order. matchInvoice always sets it, so
   * billedTwice finds "an earlier line (lower lineNo)" independently of order (D-008, RMF-3).
   * A rule called directly without it falls back to priorLines.
   */
  invoiceLines?: readonly InvoiceLine[];
}

/** null = not applicable (including: rule not in ctx.enabled). */
export type Rule = (line: InvoiceLine, ctx: RuleContext) => Verdict | null;

export interface RosterEntry {
  personKey: string;
  role: string;
  accountId?: string;
  activeFrom: IsoDate;
  activeTo?: IsoDate;
}

export interface Footprint {
  personKey: string;
  kind: 'assignee' | 'comment' | 'transition' | 'worklog';
  at: IsoInstant;
  matchedBy?: MatchedBy;
}

export type FairPayKind =
  | 'REVIEWED_LINKED_PR'
  | 'COMMENTED_ON_SIBLING'
  | 'MENTIONED_ON_TICKET'
  | 'REOPENED_IN_PERIOD'
  | 'LINKED_PAGE';

export type FairPayState = 'OPEN' | 'DISMISSED' | 'CONCEDED';

export interface FairPayItem {
  id: string;
  kind: FairPayKind;
  source: 'graph' | 'jira';
  summary: string;
  evidence: EvidenceRef[];
  state: FairPayState;
}

export type LineState = 'PENDING' | 'CLEAN' | 'FLAGGED' | 'CONTESTED' | 'REJECTED' | 'SETTLED';

export type ContestState = 'OPEN' | 'UPHELD' | 'REJECTED';

export interface LineRecord extends InvoiceLine {
  state: LineState;
  releasedCents: Cents;
  heldCents: Cents;
  disputedCents: Cents;
  creditedCents: Cents;
  verdicts: Verdict[];
  fairPay: FairPayItem[];
  contest?: { state: ContestState; openedAt: IsoInstant };
}

export type InvoiceState =
  | 'DRAFT'
  | 'BLOCKED_ARREARS'
  | 'RECEIVED'
  | 'MATCHING'
  | 'MATCH_FAILED'
  | 'IN_REVIEW'
  | 'CLOSED';

export interface InvoiceSnapshot {
  header: InvoiceHeader;
  state: InvoiceState;
  lines: LineRecord[];
}

/** SUPPORTED = clean. */
export interface LineResult {
  lineId: string;
  status: VerdictStatus;
  disputedCents: Cents;
  verdicts: Verdict[];
}

export interface OpenItem {
  invoiceId: string;
  invoiceNumber: string;
  periodEnd: IsoDate;
  lineId: string;
  lineNo: number;
  contestId?: string;
  since: IsoInstant;
  /**
   * The `submittedAt` of the item's invoice (added in the M1 review, REV-3). The SUBMIT gate
   * orders invoices by this adapter-written instant, never by the vendor-written period.
   */
  invoiceSubmittedAt?: IsoInstant;
}

export interface ArrearsState {
  vendorOwes: OpenItem[];
  buyerOwes: OpenItem[];
}

export type GateCode =
  | 'VENDOR_ARREARS'
  | 'BUYER_ARREARS'
  | 'OPEN_EXCEPTIONS'
  | 'OPEN_FAIR_PAY'
  | 'OPEN_CONTEST'
  | 'MATCH_RUNNING'
  | 'NOT_READY';

export type GateName = 'SUBMIT' | 'RELEASE' | 'SHORT_PAY' | 'CLOSE';

export interface GateDecision {
  allowed: boolean;
  code: GateCode | null;
  message: string;
  blockers: OpenItem[];
  /**
   * Which gate produced the decision and for which invoice (added in the M1 review, REV-8).
   * evaluateGate always sets both; the line and invoice machines refuse a decision whose `gate`
   * is not the one their event needs, so a RELEASE decision can never authorise a short-pay.
   */
  gate?: GateName;
  invoiceId?: string;
}

export type LineEvent =
  | { type: 'MATCHED' | 'RECHECK'; result: LineResult }
  | { type: 'DISMISS_FAIR_PAY'; itemId: string }
  | { type: 'RELEASE' | 'CONCEDE' | 'UPHOLD' | 'REJECT' | 'ACCEPT_CREDIT' }
  /**
   * `at` is the instant the adapter records for the contest (contest.openedAt). Core reads no
   * clock; without it the line machine writes CONTEST_OPENED_AT_UNSET (SGR-1, INT-1).
   */
  | { type: 'CONTEST'; at?: IsoInstant }
  | { type: 'SHORT_PAY'; gate: GateDecision };

export type LineEventType = LineEvent['type'];

/**
 * Invoice state machine events (invoiceMachine.ts). The architecture names the states and
 * transitions only; the event names are the scaffold's decision (DECISIONS.md D-004).
 *   SUBMIT          DRAFT -> RECEIVED (gate.allowed) | BLOCKED_ARREARS (refused by VENDOR_ARREARS)
 *   ARREARS_CLEARED BLOCKED_ARREARS -> RECEIVED (guard: gate.allowed)
 *   START_MATCH     RECEIVED -> MATCHING; MATCH_FAILED -> MATCHING (retry)
 *   MATCH_FAILED    MATCHING -> MATCH_FAILED
 *   MATCH_DONE      MATCHING -> IN_REVIEW
 *   CLOSE           IN_REVIEW -> CLOSED (guard: gate.allowed)
 */
export type InvoiceEvent =
  | { type: 'SUBMIT'; gate: GateDecision }
  | { type: 'ARREARS_CLEARED'; gate: GateDecision }
  | { type: 'START_MATCH' }
  | { type: 'MATCH_FAILED' }
  | { type: 'MATCH_DONE' }
  | { type: 'CLOSE'; gate: GateDecision };

export type SkipReason =
  | 'EMPTY'
  | 'COLUMNS'
  | 'HOURS'
  | 'RATE'
  | 'AMOUNT'
  | 'TICKET_KEY'
  | 'NEGATIVE'
  | 'FORMULA'
  | 'DUPLICATE'
  | 'OVER_LIMIT';

export interface Refusal {
  code: 'ILLEGAL_TRANSITION' | 'GATE_REFUSED' | 'NOTHING_TO_RELEASE' | 'UNKNOWN_ITEM';
  message: string;
  gate?: GateDecision;
}

export type LineEventResult = { ok: true; line: LineRecord } | { ok: false; refusal: Refusal };
export type InvoiceEventResult = { ok: true; state: InvoiceState } | { ok: false; refusal: Refusal };

/** Money one release paid on one line (added in the M1 review, REV-15). */
export interface ReleasePart {
  lineId: string;
  amountCents: Cents;
}

export interface Release {
  id: string;
  invoiceId: string;
  seq: number;
  releasedCents: Cents;
  lineIds: string[];
  at: IsoInstant;
  /**
   * Per-line amounts, in `lineIds` order (REV-15). releaseUndisputed always sets it; the adapter
   * stores it with the PENDING releases row so the ledger rows and the ERP export can be rebuilt
   * from the post-release state after an interrupted release.
   */
  parts?: ReleasePart[];
}

export interface ImportWarning {
  row?: number;
  code: 'HEADER_MISMATCH' | 'MIXED_HEADER' | 'ROWS_SKIPPED';
  message: string;
}

export interface SkippedRow {
  row: number;
  reason: SkipReason;
  raw: string;
}

/** Literal limits as written in the architecture signature. */
export interface ParseCsvOptions {
  maxLines: 200;
  maxBytes: 262144;
  vendorId: string;
  submittedAt: IsoInstant;
}

export interface ParseCsvResult {
  header: InvoiceHeader | null;
  lines: InvoiceLine[];
  skipped: SkippedRow[];
  warnings: ImportWarning[];
}

/** A page linked to a ticket (Confluence remote link from Jira, or a graph edge). RMF-13. */
export interface LinkedPage {
  pageId: string;
  title: string;
  /** People who authored or edited the page. */
  personKeys: string[];
  source: 'graph' | 'jira';
}

export interface CounterEvidenceInput {
  tickets: Record<string, TicketEvidence>;
  /** ticket -> same-epic keys */
  siblings: Record<string, string[]>;
  /** keyed by ticket */
  graph?: { prReviewers: Record<string, string[]>; comments: Record<string, Footprint[]> };
  /** keyed by ticket; filled by M2's jira/evidence.ts from remote links (RMF-13). */
  linkedPages?: Record<string, LinkedPage[]>;
}

export interface Period {
  start: IsoDate;
  end: IsoDate;
}

export interface RealWorklog {
  ticketKey: string;
  personKey: string;
  role: string;
  minutes: number;
  started: IsoInstant;
}

export interface ReleaseResult {
  lines: LineRecord[];
  release: Release;
  ledger: LedgerEntry[];
}

export interface Scorecard {
  vendorCleanLineRate: number;
  buyerOverturnRate: number;
}

/** Money totals over every line of one invoice (totals.ts). */
export interface InvoiceTotals {
  invoicedCents: Cents;
  releasedCents: Cents;
  heldCents: Cents;
  disputedCents: Cents;
  creditedCents: Cents;
}

export type ReceiptFormat = 'markdown' | 'adf' | 'text';
