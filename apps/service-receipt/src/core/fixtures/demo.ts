// Demo fixture: SOW, cast, the 34-line November invoice and the October invoice.
// Used by the seeder (M3) AND by tests; every judge-path figure comes from here.
// The period is rolling: "November" and "October" are only the labels for the test anchor
// 2026-11-30 (ARCHITECTURE.md section 1 "Period labels").
//
// PURE and deterministic: every date is computed from `anchor` with integer calendar
// arithmetic (no clock, no Date), every id comes from ids.ts, every amount is integer cents.
// Date rule (DECISIONS.md, fixtures-golden-receipt-demo):
//   November period = [anchor - 29, anchor]          (30 days, the rolling window)
//   October period  = [anchor - 45, anchor - 15]     (31 days, overlaps November by 15 days)
import { invoiceId, stableLineId } from '../ids';
import { cents } from '../money';
import { defaultEnabledRules } from '../rules/index';
import type {
  CounterEvidenceInput,
  Cents,
  EvidenceRef,
  Footprint,
  InvoiceHeader,
  InvoiceLine,
  InvoiceSnapshot,
  IsoDate,
  IsoInstant,
  LedgerEntry,
  LineRecord,
  RuleId,
  Sow,
  TicketEvidence,
  Worklog,
} from '../types';

/** The anchor the golden test uses; its periods are labelled November and October. */
export const DEMO_TEST_ANCHOR: IsoDate = '2026-11-30';

export const DEMO_LINE_COUNT = 34;
export const DEMO_INVOICED_CENTS = 8_640_000 as Cents; // $86,400

/** The four flagged November lines (ARCHITECTURE.md section 1, judge path). */
export const DEMO_FLAGGED = {
  billedTwice: { lineNo: 17, rule: 'BILLED_TWICE', cents: 480_000 as Cents }, // $4,800, links the October line
  noFootprint: { lineNo: 9, rule: 'NO_FOOTPRINT', cents: 144_000 as Cents }, // $1,440, conceded after Fair-Pay
  outOfScope: { lineNo: 30, rule: 'OUT_OF_SCOPE', cents: 48_000 as Cents }, // $480, vendor wins on contest
  milestone: { lineNo: 34, rule: 'ACCEPTANCE_NOT_MET', cents: 240_000 as Cents }, // $2,400, flips when 3 Sev-1 bugs close
} as const satisfies Record<string, { lineNo: number; rule: RuleId; cents: Cents }>;

export interface DemoPerson {
  personKey: string;
  displayName: string;
  role: string;
  /** Alias matched in worklog text, comments and labels on demo sites (no users are created). */
  alias: string;
}

export interface DemoEpic {
  key: string;
  name: string;
  /** Listed in sow.scope.epics. */
  inScope: boolean;
}

export interface DemoFixture {
  anchor: IsoDate;
  vendorId: string;
  vendorName: string;
  cast: DemoPerson[];
  sow: Sow;
  /** The invoice the judge submits ("November" at the test anchor). 34 lines, $86,400. */
  november: { header: InvoiceHeader; lines: InvoiceLine[] };
  /** The earlier invoice ("October"): released, with ledger rows and exactly one OPEN contest. */
  october: InvoiceSnapshot;
  /** Paid ledger before the November invoice arrives (October's released lines). */
  ledger: LedgerEntry[];
  /** Ticket evidence keyed by upper-case ticket key, as jira/evidence.ts would build it. */
  tickets: Record<string, TicketEvidence>;
  /** Milestone counts at submit time (line 34 fails) ... */
  countsBefore: Record<string, number | null>;
  /** ... and after three Sev-1 bugs are closed (line 34 passes). */
  countsAfter: Record<string, number | null>;
  /** Jira-sourced counter-evidence input for Fair-Pay (line 9 must yield at least one item). */
  counterEvidence: CounterEvidenceInput;
  /** Rules enabled for the demo (ACCEPTED_BEFORE_PERIOD off: realSiteRules = false). */
  enabled: ReadonlySet<RuleId>;
  /** Epics the seeder creates; only the in-scope ones are in sow.scope.epics. */
  epics: DemoEpic[];
  /** The eight open Sev-1 bugs the milestone JQL counts; step 6 closes the first three. */
  sev1Bugs: string[];
}

// ---------------------------------------------------------------------------------------------
// Calendar arithmetic on 'YYYY-MM-DD' (proleptic Gregorian, UTC), integers only.

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function daysInMonth(y: number, m: number): number {
  if (m === 2) return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28;
  return [4, 6, 9, 11].includes(m) ? 30 : 31;
}

/** Days since 1970-01-01 for a civil date (H. Hinnant's days_from_civil). */
function daysFromCivil(y: number, m: number, d: number): number {
  const yy = m <= 2 ? y - 1 : y;
  const era = Math.floor(yy / 400);
  const yoe = yy - era * 400;
  const mp = (m + 9) % 12;
  const doy = Math.floor((153 * mp + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

function civilFromDays(z: number): IsoDate {
  const zz = z + 719468;
  const era = Math.floor(zz / 146097);
  const doe = zz - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp < 10 ? mp + 3 : mp - 9;
  const y = yoe + era * 400 + (m <= 2 ? 1 : 0);
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function parseIsoDate(iso: IsoDate): number {
  const m = ISO_DATE_RE.exec(iso);
  if (!m) throw new Error(`demoFixture: anchor must be YYYY-MM-DD, got "${iso}"`);
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < 1971 || y > 9998 || mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo)) {
    throw new Error(`demoFixture: "${iso}" is not a calendar date`);
  }
  return daysFromCivil(y, mo, d);
}

/** `iso` plus `days` calendar days (negative goes back). Throws on a malformed date. */
export function addDays(iso: IsoDate, days: number): IsoDate {
  if (!Number.isSafeInteger(days)) throw new Error(`addDays: ${days} is not an integer`);
  return civilFromDays(parseIsoDate(iso) + days);
}

function at(day: IsoDate, hhmm: string): IsoInstant {
  return `${day}T${hhmm}:00.000Z`;
}

// ---------------------------------------------------------------------------------------------
// Cast, rates, scope.

const VENDOR_ID = 'vendor-brightline';
const VENDOR_NAME = 'Brightline Digital (demo vendor)';
const PROJECT = 'CHK';
/** Label that marks the milestone's open critical bugs (the seeder sets it; the JQL counts it). */
export const SEV1_LABEL = 'sev-1';

/**
 * Optional key mapping for a live site (DECISIONS.md M3-1). The fixture names tickets by logical
 * keys (epics CHK-1..3, November tickets CHK-101..133, October CHK-201..212, Sev-1 bugs CHK-150..157);
 * a seeder creates the issues, records which real key each logical key became, and builds the
 * fixture with this mapping so line ids, ledger rows and evidence all use the real keys.
 */
export interface DemoKeys {
  project: string;
  key(logical: string): string;
}

/** Every logical key the seeder must create in Jira, in creation order (epics first). */
export function demoLogicalKeys(): { epics: string[]; tickets: string[]; octoberTickets: string[]; sev1Bugs: string[] } {
  return {
    epics: EPICS.map((e) => e.key),
    tickets: NOVEMBER_TM.map((r) => `${PROJECT}-${100 + r[0]}`),
    // October-only tickets (line 7 shares November line 17's ticket, so it is not listed twice).
    octoberTickets: OCTOBER_TM.filter((r) => r[0] !== OCTOBER_DOUBLE_LINE).map((r) => `${PROJECT}-${200 + r[0]}`),
    sev1Bugs: Array.from({ length: 8 }, (_, i) => `${PROJECT}-${150 + i}`),
  };
}
const MILESTONE_ID = 'MS-SEV1';

const CAST: readonly DemoPerson[] = [
  { personKey: 'priya', displayName: 'Priya Raman', role: 'senior', alias: 'bl-priya' },
  { personKey: 'tomas', displayName: 'Tomas Silva', role: 'dev', alias: 'bl-tomas' },
  { personKey: 'mei', displayName: 'Mei Chen', role: 'dev', alias: 'bl-mei' },
  { personKey: 'jonas', displayName: 'Jonas Berg', role: 'qa', alias: 'bl-jonas' },
  { personKey: 'ada', displayName: 'Ada Okafor', role: 'dev', alias: 'bl-ada' },
  { personKey: 'leo', displayName: 'Leo Martin', role: 'qa', alias: 'bl-leo' },
];

/** Card rates in cents per hour. Every demo line bills exactly the card rate. */
const RATES: Readonly<Record<string, number>> = { senior: 15_000, dev: 12_000, qa: 9_000 };

const EPICS: readonly DemoEpic[] = [
  { key: 'CHK-1', name: 'Checkout redesign', inScope: true },
  { key: 'CHK-2', name: 'Payments hardening', inScope: true },
  { key: 'CHK-3', name: 'Loyalty points (not in the SOW)', inScope: false },
];

function roleOf(personKey: string): string {
  const p = CAST.find((x) => x.personKey === personKey);
  if (!p) throw new Error(`demoFixture: unknown person ${personKey}`);
  return p.role;
}

function rateOf(personKey: string): Cents {
  const r = RATES[roleOf(personKey)];
  if (r === undefined) throw new Error(`demoFixture: no rate for ${personKey}`);
  return cents(r);
}

// ---------------------------------------------------------------------------------------------
// November lines 1..33 are T&M on CHK-(100 + lineNo); line 34 is the Sev-1 milestone.
// [lineNo, person, hours, description]. Clean lines total $77,280; with lines 9, 17, 30 and 34
// the invoice is $86,400.

type TmRow = readonly [lineNo: number, person: string, hours: number, description: string];

const NOVEMBER_TM: readonly TmRow[] = [
  [1, 'priya', 24, 'Checkout flow architecture review'],
  [2, 'tomas', 16, 'Cart API pagination'],
  [3, 'mei', 32, 'Address form validation'],
  [4, 'jonas', 20, 'Regression suite: cart'],
  [5, 'ada', 12, 'Promo code service'],
  [6, 'leo', 28, 'Exploratory testing: guest checkout'],
  [7, 'priya', 32, 'Payment provider abstraction'],
  [8, 'tomas', 24, 'Order summary component'],
  [9, 'leo', 16, 'Accessibility audit: checkout'],
  [10, 'jonas', 20, 'Test data generator'],
  [11, 'ada', 24, 'Shipping options API'],
  [12, 'leo', 16, 'Cross-browser pass'],
  [13, 'priya', 32, 'Checkout performance budget'],
  [14, 'tomas', 20, 'Saved cards UI'],
  [15, 'mei', 12, 'Tax calculation fixes'],
  [16, 'jonas', 28, 'Load test plan'],
  [17, 'tomas', 40, '3-D Secure challenge flow'],
  [18, 'leo', 24, 'Payment failure scenarios'],
  [19, 'priya', 16, 'Fraud rules integration design'],
  [20, 'tomas', 20, 'Refund endpoint'],
  [21, 'mei', 24, 'Webhook retries'],
  [22, 'jonas', 16, 'Contract tests: payment provider'],
  [23, 'ada', 32, 'Idempotency keys for payments'],
  [24, 'leo', 20, 'Chargeback flow testing'],
  [25, 'priya', 12, 'PCI scope review'],
  [26, 'tomas', 28, 'Wallet payments (Apple Pay)'],
  [27, 'mei', 14, 'Currency rounding fixes'],
  [28, 'jonas', 24, 'Payment regression suite'],
  [29, 'ada', 16, 'Receipt email template'],
  [30, 'mei', 4, 'Loyalty points balance widget'],
  [31, 'priya', 24, 'Payments runbook'],
  [32, 'tomas', 16, 'Settlement report export'],
  [33, 'mei', 32, 'Payment status polling'],
];

const NO_FOOTPRINT_LINE = DEMO_FLAGGED.noFootprint.lineNo; // 9
const BILLED_TWICE_LINE = DEMO_FLAGGED.billedTwice.lineNo; // 17
const OUT_OF_SCOPE_LINE = DEMO_FLAGGED.outOfScope.lineNo; // 30
const MILESTONE_LINE = DEMO_FLAGGED.milestone.lineNo; // 34
/** The in-scope sibling (same epic as line 9) on which line 9's person left a comment. */
const SIBLING_COMMENT_LINE = 11;

function novemberTicketKey(lineNo: number): string {
  return `${PROJECT}-${100 + lineNo}`;
}

function novemberEpic(lineNo: number): string {
  if (lineNo === OUT_OF_SCOPE_LINE) return 'CHK-3';
  return lineNo <= 16 ? 'CHK-1' : 'CHK-2';
}

// October: 12 lines, all released except line 12 (contested, OPEN). Line 7 bills the same
// person and ticket as November line 17; every other October ticket is CHK-2xx.
const OCTOBER_TM: readonly TmRow[] = [
  [1, 'priya', 24, 'Checkout discovery workshop'],
  [2, 'mei', 16, 'Basket persistence'],
  [3, 'jonas', 16, 'Test strategy'],
  [4, 'ada', 24, 'Inventory reservation API'],
  [5, 'leo', 12, 'Smoke tests: staging'],
  [6, 'priya', 16, 'Payments vendor shortlist'],
  [7, 'tomas', 40, '3-D Secure challenge flow'],
  [8, 'mei', 20, 'Checkout analytics events'],
  [9, 'jonas', 24, 'Device lab setup'],
  [10, 'ada', 16, 'Feature flags for checkout'],
  [11, 'leo', 8, 'Bug bash: basket'],
  [12, 'ada', 8, 'Gift card redemption spike'],
];
const OCTOBER_DOUBLE_LINE = 7;
const OCTOBER_CONTESTED_LINE = 12;

function octoberTicketKey(lineNo: number): string {
  return lineNo === OCTOBER_DOUBLE_LINE ? novemberTicketKey(BILLED_TWICE_LINE) : `${PROJECT}-${200 + lineNo}`;
}

// ---------------------------------------------------------------------------------------------

function tmLine(row: TmRow, ticketKey: string): Omit<InvoiceLine, 'id'> {
  const [lineNo, person, hours, description] = row;
  const rate = rateOf(person);
  const minutes = hours * 60;
  return {
    lineNo,
    kind: 'TM',
    personKey: person,
    role: roleOf(person),
    ticketKey,
    minutes,
    rateCents: rate,
    invoicedCents: cents(hours * rate), // whole hours: exactly mulRate(minutes, rate)
    description,
  };
}

/** Split `hours` into 8-hour worklogs on consecutive days starting at `firstDay`. */
function worklogsFor(person: string, hours: number, firstDay: IsoDate): Worklog[] {
  const out: Worklog[] = [];
  let left = hours * 60;
  let k = 0;
  while (left > 0) {
    const minutes = Math.min(480, left);
    const day = addDays(firstDay, k);
    out.push({ personKey: person, minutes, started: at(day, '09:00'), created: at(day, '17:30') });
    left -= minutes;
    k += 1;
  }
  return out;
}

/** Ticket on which `person` did `hours` of work starting `firstDay`: assignee, worklogs, transition. */
function workedTicket(key: string, epicKey: string, person: string, hours: number, firstDay: IsoDate, projectKey: string = PROJECT): TicketEvidence {
  const worklogs = worklogsFor(person, hours, firstDay);
  const lastDay = addDays(firstDay, worklogs.length - 1);
  const footprints: Footprint[] = [
    { personKey: person, kind: 'assignee', at: at(firstDay, '08:30') },
    ...worklogs.map((w): Footprint => ({ personKey: person, kind: 'worklog', at: w.started })),
    { personKey: person, kind: 'transition', at: at(lastDay, '18:00') },
  ];
  return {
    key,
    exists: true,
    projectKey,
    epicKey,
    resolvedAt: at(lastDay, '18:00'),
    reopenedInPeriod: false,
    footprints,
    worklogs,
  };
}

function header(vendorId: string, invoiceNumber: string, periodStart: IsoDate, periodEnd: IsoDate, submittedAt: IsoInstant): InvoiceHeader {
  return { invoiceId: invoiceId(vendorId, invoiceNumber), vendorId, invoiceNumber, periodStart, periodEnd, submittedAt };
}

function withIds(h: InvoiceHeader, lines: Omit<InvoiceLine, 'id'>[]): InvoiceLine[] {
  // occurrence counts earlier rows with the same identity (all demo rows are distinct, so 0).
  const seen = new Map<string, number>();
  return lines.map((l) => {
    const identity = [l.kind, l.personKey ?? '', l.ticketKey ?? '', l.milestoneId ?? ''].join('|');
    const occurrence = seen.get(identity) ?? 0;
    seen.set(identity, occurrence + 1);
    return { id: stableLineId(h, l, occurrence), ...l };
  });
}

function compactDate(iso: IsoDate): string {
  return iso.replace(/-/g, '');
}

/**
 * Build the demo for a given anchor day (the last day of the "November" period).
 * Deterministic: the same anchor always gives the same fixture, ids included.
 */
export function demoFixture(anchor: IsoDate, keys?: DemoKeys): DemoFixture {
  parseIsoDate(anchor);
  // Logical keys (CHK-1, CHK-101, ...) map to the keys a site really issued (DECISIONS.md M3-1).
  const K = (logical: string): string => keys?.key(logical) ?? logical;
  const P = keys?.project ?? PROJECT;
  const nTicket = (lineNo: number): string => K(novemberTicketKey(lineNo));
  const nEpic = (lineNo: number): string => K(novemberEpic(lineNo));
  const oTicket = (lineNo: number): string => K(octoberTicketKey(lineNo));

  // Periods (see the date rule at the top of this file).
  const novStart = addDays(anchor, -29);
  const novEnd = anchor;
  const octStart = addDays(anchor, -45);
  const octEnd = addDays(anchor, -15);
  const novDay = (k: number): IsoDate => addDays(novStart, k);
  const octDay = (k: number): IsoDate => addDays(octStart, k);

  const roster = CAST.map((p) => ({ personKey: p.personKey, role: p.role, activeFrom: addDays(anchor, -365) }));
  const sow: Sow = {
    id: 'sow-brightline-checkout',
    capCents: cents(75_000_000), // $750,000
    graceDays: 3,
    scope: { projects: [P], epics: EPICS.filter((e) => e.inScope).map((e) => K(e.key)) },
    rates: Object.fromEntries(Object.entries(RATES).map(([role, r]) => [role, cents(r)])),
    roster,
    milestones: [
      {
        id: MILESTONE_ID,
        feeCents: DEMO_FLAGGED.milestone.cents,
        // A label, not a priority: standard sites have no "Sev-1" priority, and an unknown value makes the JQL fail.
        jql: `project = ${P} AND labels = "${SEV1_LABEL}" AND statusCategory != Done`,
        comparator: '<=',
        threshold: 5,
      },
    ],
  };

  // ---- Tickets -------------------------------------------------------------------------------
  const tickets: Record<string, TicketEvidence> = {};

  for (const row of NOVEMBER_TM) {
    const [lineNo, person, hours] = row;
    const key = nTicket(lineNo);
    const epic = nEpic(lineNo);
    if (lineNo === NO_FOOTPRINT_LINE) {
      // Someone else holds the ticket; the billed person left nothing on it. It was reopened in
      // the period, and the billed person commented on a sibling (Fair-Pay counter-evidence).
      tickets[key] = {
        key,
        exists: true,
        projectKey: P,
        epicKey: epic,
        reopenedInPeriod: true,
        footprints: [
          { personKey: 'jonas', kind: 'assignee', at: at(novDay(3), '10:00') },
          { personKey: 'jonas', kind: 'transition', at: at(novDay(12), '15:00') },
        ],
        worklogs: [],
      };
    } else if (lineNo === BILLED_TWICE_LINE) {
      // Work done in the 15 days both periods share: billed in October and again in November.
      tickets[key] = workedTicket(key, epic, person, hours, novDay(1), P);
    } else {
      const firstDay = novDay(1 + ((lineNo * 3) % 20)); // at most 4 worklog days, ends by day 24
      tickets[key] = workedTicket(key, epic, person, hours, firstDay, P);
    }
  }
  const siblingKey = nTicket(SIBLING_COMMENT_LINE);
  const leo = NOVEMBER_TM.find((r) => r[0] === NO_FOOTPRINT_LINE)![1];
  tickets[siblingKey]!.footprints.push({ personKey: leo, kind: 'comment', at: at(novDay(6), '11:00') });

  for (const row of OCTOBER_TM) {
    const [lineNo, person, hours] = row;
    if (lineNo === OCTOBER_DOUBLE_LINE) continue; // CHK-117, built above
    const key = oTicket(lineNo);
    const epic = K(lineNo % 2 === 1 ? 'CHK-1' : 'CHK-2');
    if (lineNo === OCTOBER_CONTESTED_LINE) {
      tickets[key] = {
        key,
        exists: true,
        projectKey: P,
        epicKey: epic,
        reopenedInPeriod: false,
        footprints: [{ personKey: 'leo', kind: 'assignee', at: at(octDay(4), '10:00') }],
        worklogs: [],
      };
    } else {
      // October-only work, logged before the November period starts.
      tickets[key] = workedTicket(key, epic, person, hours, octDay(1 + ((lineNo * 2) % 10)), P);
    }
  }

  // ---- November invoice ----------------------------------------------------------------------
  const novNumber = `BL-${compactDate(novEnd)}`;
  const novHeader = header(VENDOR_ID, novNumber, novStart, novEnd, at(addDays(novEnd, 1), '09:00'));
  const novRaw: Omit<InvoiceLine, 'id'>[] = NOVEMBER_TM.map((row) => tmLine(row, nTicket(row[0])));
  novRaw.push({
    lineNo: MILESTONE_LINE,
    kind: 'MILESTONE',
    milestoneId: MILESTONE_ID,
    invoicedCents: DEMO_FLAGGED.milestone.cents,
    description: 'Milestone: at most 5 open Sev-1 bugs',
  });
  const novLines = withIds(novHeader, novRaw);

  // ---- October invoice (released, one OPEN contest) ------------------------------------------
  const octNumber = `BL-${compactDate(octEnd)}`;
  const octHeader = header(VENDOR_ID, octNumber, octStart, octEnd, at(addDays(octEnd, 1), '09:00'));
  const octLines = withIds(
    octHeader,
    OCTOBER_TM.map((row) => tmLine(row, oTicket(row[0]))),
  );
  const octRecords: LineRecord[] = octLines.map((l): LineRecord => {
    if (l.lineNo === OCTOBER_CONTESTED_LINE) {
      const evidence: EvidenceRef[] = [{ type: 'ticket', ref: l.ticketKey!, label: `${l.ticketKey} has no activity by ${l.personKey}` }];
      return {
        ...l,
        state: 'CONTESTED',
        releasedCents: cents(0),
        heldCents: l.invoicedCents,
        disputedCents: l.invoicedCents,
        creditedCents: cents(0),
        verdicts: [
          {
            rule: 'NO_FOOTPRINT',
            status: 'PARTIAL',
            atIssueCents: l.invoicedCents,
            message: `No assignee, comment, transition or worklog by ${l.personKey} on ${l.ticketKey}. Ask the vendor.`,
            evidence,
          },
        ],
        fairPay: [],
        contest: { state: 'OPEN', openedAt: at(addDays(octEnd, 3), '14:00') },
      };
    }
    return {
      ...l,
      state: 'SETTLED',
      releasedCents: l.invoicedCents,
      heldCents: cents(0),
      disputedCents: cents(0),
      creditedCents: cents(0),
      verdicts: [],
      fairPay: [],
    };
  });
  const october: InvoiceSnapshot = { header: octHeader, state: 'IN_REVIEW', lines: octRecords };
  const ledger: LedgerEntry[] = octRecords
    .filter((l) => l.releasedCents > 0)
    .map((l) => ({
      invoiceId: octHeader.invoiceId,
      lineId: l.id,
      ticketKey: l.ticketKey,
      personKey: l.personKey,
      periodStart: octHeader.periodStart,
      periodEnd: octHeader.periodEnd,
      paidCents: l.releasedCents,
    }));

  // ---- Fair-Pay input: same-epic siblings over every ticket -----------------------------------
  const byEpic = new Map<string, string[]>();
  for (const t of Object.values(tickets)) {
    if (!t.epicKey) continue;
    const list = byEpic.get(t.epicKey) ?? [];
    list.push(t.key);
    byEpic.set(t.epicKey, list);
  }
  const siblings: Record<string, string[]> = {};
  for (const t of Object.values(tickets)) {
    siblings[t.key] = t.epicKey ? (byEpic.get(t.epicKey) ?? []).filter((k) => k !== t.key) : [];
  }

  const sev1Bugs = Array.from({ length: 8 }, (_, i) => K(`${PROJECT}-${150 + i}`));

  return {
    anchor,
    vendorId: VENDOR_ID,
    vendorName: VENDOR_NAME,
    cast: CAST.map((p) => ({ ...p })),
    sow,
    november: { header: novHeader, lines: novLines },
    october,
    ledger,
    tickets,
    countsBefore: { [MILESTONE_ID]: sev1Bugs.length }, // 8 open: fails <= 5
    countsAfter: { [MILESTONE_ID]: sev1Bugs.length - 3 }, // 5 open: passes <= 5
    counterEvidence: { tickets, siblings },
    enabled: defaultEnabledRules(false),
    epics: EPICS.map((e) => ({ ...e, key: K(e.key) })),
    sev1Bugs,
  };
}
