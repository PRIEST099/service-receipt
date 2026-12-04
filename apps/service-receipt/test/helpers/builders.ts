// Shared test data builders. FROZEN after the scaffold: packages add their own local
// builders in their own test files rather than editing this one.
// Builders only shape data; they never call core logic, so they work before it exists.
import type {
  Cents,
  InvoiceHeader,
  InvoiceLine,
  InvoiceSnapshot,
  LedgerEntry,
  LineRecord,
  Milestone,
  RosterEntry,
  RuleContext,
  RuleId,
  Sow,
  TicketEvidence,
} from '../../src/core/types';

export const ALL_RULES: readonly RuleId[] = [
  'BILLED_TWICE',
  'NOT_ON_ROSTER',
  'RATE_DRIFT',
  'OUT_OF_SCOPE',
  'CAP_OVERRUN',
  'LATE_EVIDENCE',
  'ACCEPTANCE_NOT_MET',
  'ACCEPTED_BEFORE_PERIOD',
  'NO_FOOTPRINT',
];

/** Test-only Cents constructor (core code uses money.cents). Rejects non-integers. */
export function c(n: number): Cents {
  if (!Number.isSafeInteger(n)) throw new Error(`test builder: ${n} is not an integer cent value`);
  return n as Cents;
}

export function makeHeader(over: Partial<InvoiceHeader> = {}): InvoiceHeader {
  return {
    invoiceId: 'inv-nov',
    vendorId: 'vendor-1',
    invoiceNumber: 'INV-2026-11',
    periodStart: '2026-11-01',
    periodEnd: '2026-11-30',
    submittedAt: '2026-12-01T09:00:00.000Z',
    ...over,
  };
}

/** A T&M line: 8 h of dev at $120/h = $960 on CHK-1 by alice. */
export function makeLine(over: Partial<InvoiceLine> = {}): InvoiceLine {
  return {
    id: 'line-1',
    lineNo: 1,
    kind: 'TM',
    personKey: 'alice',
    role: 'dev',
    ticketKey: 'CHK-1',
    minutes: 480,
    rateCents: c(12_000),
    invoicedCents: c(96_000),
    description: 'Checkout work',
    ...over,
  };
}

/** A milestone line for milestone M1 with a $2,400 fee. */
export function makeMilestoneLine(over: Partial<InvoiceLine> = {}): InvoiceLine {
  return {
    id: 'line-m1',
    lineNo: 2,
    kind: 'MILESTONE',
    milestoneId: 'M1',
    invoicedCents: c(240_000),
    description: 'Milestone: Sev-1 bugs under control',
    ...over,
  };
}

export function makeRoster(over: Partial<RosterEntry> = {}): RosterEntry {
  return { personKey: 'alice', role: 'dev', activeFrom: '2026-01-01', ...over };
}

export function makeMilestone(over: Partial<Milestone> = {}): Milestone {
  return {
    id: 'M1',
    feeCents: c(240_000),
    jql: 'project = CHK AND priority = Sev-1 AND statusCategory != Done',
    comparator: '<=',
    threshold: 5,
    ...over,
  };
}

export function makeSow(over: Partial<Sow> = {}): Sow {
  return {
    id: 'sow-1',
    capCents: c(50_000_000),
    graceDays: 3,
    scope: { projects: ['CHK'], epics: [] },
    rates: { dev: c(12_000), qa: c(9_000) },
    roster: [makeRoster()],
    milestones: [makeMilestone()],
    ...over,
  };
}

/** Ticket CHK-1 in scope, with alice as assignee and an in-period, on-time worklog of 8 h. */
export function makeTicket(over: Partial<TicketEvidence> = {}): TicketEvidence {
  return {
    key: 'CHK-1',
    exists: true,
    projectKey: 'CHK',
    reopenedInPeriod: false,
    footprints: [{ personKey: 'alice', kind: 'assignee', at: '2026-11-03T10:00:00.000Z' }],
    worklogs: [
      { personKey: 'alice', minutes: 480, started: '2026-11-03T09:00:00.000Z', created: '2026-11-03T17:00:00.000Z' },
    ],
    ...over,
  };
}

export function makeLedgerEntry(over: Partial<LedgerEntry> = {}): LedgerEntry {
  return {
    invoiceId: 'inv-oct',
    lineId: 'oct-line-1',
    ticketKey: 'CHK-1',
    personKey: 'alice',
    periodStart: '2026-10-01',
    periodEnd: '2026-10-31',
    paidCents: c(96_000),
    ...over,
  };
}

export function makeCtx(over: Partial<RuleContext> = {}): RuleContext {
  return {
    invoice: makeHeader(),
    sow: makeSow(),
    ledger: [],
    tickets: { 'CHK-1': makeTicket() },
    counts: { M1: 3 },
    priorLines: [],
    enabled: new Set(ALL_RULES),
    ...over,
  };
}

/** A matched CLEAN line holding its full amount (released 0, held = invoiced). */
export function makeLineRecord(over: Partial<LineRecord> = {}): LineRecord {
  const base = makeLine(over);
  return {
    ...base,
    state: 'CLEAN',
    releasedCents: c(0),
    heldCents: base.invoicedCents,
    disputedCents: c(0),
    creditedCents: c(0),
    verdicts: [],
    fairPay: [],
    ...over,
  };
}

export function makeSnapshot(over: Partial<InvoiceSnapshot> = {}): InvoiceSnapshot {
  return { header: makeHeader(), state: 'IN_REVIEW', lines: [makeLineRecord()], ...over };
}
