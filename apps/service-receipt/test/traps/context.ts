// Trap suite contexts (ARCHITECTURE.md section 3 test matrix, traps/T01..T20).
// Each trap gets its own RuleContext, built here from plain data and independent of the demo
// fixture: SOW (cap, grace, scope, rates, roster, milestones), ticket evidence (footprints and
// worklogs), the paid ledger, milestone counts and the enabled rule set.
// Builders only shape data. Nothing here calls core logic, so a trap's context is fixed before
// parseInvoiceCsv or matchInvoice runs, and the header that reaches the rules is the parsed one.
import type {
  Cents,
  Footprint,
  InvoiceHeader,
  InvoiceLine,
  IsoDate,
  IsoInstant,
  LedgerEntry,
  Milestone,
  RosterEntry,
  RuleContext,
  RuleId,
  Sow,
  TicketEvidence,
  Worklog,
} from '../../src/core/types';
import { ALL_RULES, c } from '../helpers/builders';

/** The adapter-supplied values every trap passes to parseInvoiceCsv. */
export const TRAP_VENDOR_ID = 'vendor-trap';
export const TRAP_SUBMITTED_AT: IsoInstant = '2026-12-01T09:00:00.000Z';
export const TRAP_PERIOD = { start: '2026-11-01', end: '2026-11-30' } as const;

/** Every rule except ACCEPTED_BEFORE_PERIOD (realSiteRules = false), built locally. */
export const DEFAULT_ENABLED: ReadonlySet<RuleId> = new Set(
  ALL_RULES.filter((r) => r !== 'ACCEPTED_BEFORE_PERIOD'),
);
/** realSiteRules = true: all nine rules. */
export const REAL_SITE_ENABLED: ReadonlySet<RuleId> = new Set(ALL_RULES);

export type TrapRuleContext = Omit<RuleContext, 'priorLines'>;

/** What a trap knows before parsing: the submit instant it is parsed with. */
export interface TrapSetup {
  submittedAt: IsoInstant;
  /** Builds the context from the parsed header and lines (ledger rows of this invoice need its id). */
  build(header: InvoiceHeader, lines: readonly InvoiceLine[]): TrapRuleContext;
}

// ---------------------------------------------------------------------------------------------
// Small builders

const RATES: Record<string, Cents> = { dev: c(12_000), qa: c(9_000) };

function roster(personKey: string, role: string, activeFrom: IsoDate = '2026-01-01', activeTo?: IsoDate): RosterEntry {
  return activeTo === undefined ? { personKey, role, activeFrom } : { personKey, role, activeFrom, activeTo };
}

const BASE_ROSTER: RosterEntry[] = [roster('alice', 'dev'), roster('bob', 'qa'), roster('carol', 'dev')];

function milestone(id: string, feeCents: number, comparator: Milestone['comparator'], threshold: number,
  jql = `project = CHK AND labels = ${id}`): Milestone {
  return { id, feeCents: c(feeCents), jql, comparator, threshold };
}

function sow(over: Partial<Sow> = {}): Sow {
  return {
    id: 'sow-trap',
    capCents: c(100_000_000), // $1,000,000: no trap reaches it unless it sets its own cap
    graceDays: 3,
    // In-scope tickets sit in project CHK under epic CHK-100, so they are in scope whether a rule
    // reads the project list, the epic list, or both.
    scope: { projects: ['CHK'], epics: ['CHK-100'] },
    rates: { ...RATES },
    roster: BASE_ROSTER.map((r) => ({ ...r })),
    milestones: [],
    ...over,
  };
}

/** One person's work on a ticket: an assignee footprint plus one worklog. */
export interface WorkSpec {
  person: string;
  minutes: number;
  /** Worklog start, inside the period by default. */
  started?: IsoInstant;
  /** Worklog creation, well before any cutoff by default. */
  created?: IsoInstant;
}

const DEFAULT_STARTED: IsoInstant = '2026-11-10T09:00:00.000Z';
const DEFAULT_CREATED: IsoInstant = '2026-11-10T17:00:00.000Z';

interface TicketSpec {
  key: string;
  projectKey?: string;
  epicKey?: string | null; // null = no epic
  exists?: boolean;
  resolvedAt?: IsoInstant;
  reopenedInPeriod?: boolean;
  work?: WorkSpec[];
  /** Extra worklogs that are not mirrored as footprints beyond the person's assignee entry. */
  extraWorklogs?: Worklog[];
}

function ticket(spec: TicketSpec): TicketEvidence {
  const work = spec.work ?? [];
  const worklogs: Worklog[] = work.map((w) => ({
    personKey: w.person,
    minutes: w.minutes,
    started: w.started ?? DEFAULT_STARTED,
    created: w.created ?? DEFAULT_CREATED,
  }));
  worklogs.push(...(spec.extraWorklogs ?? []));
  const people = [...new Set(worklogs.map((w) => w.personKey))];
  const footprints: Footprint[] = [
    ...people.map((p): Footprint => ({ personKey: p, kind: 'assignee', at: '2026-11-02T10:00:00.000Z' })),
    ...worklogs.map((w): Footprint => ({ personKey: w.personKey, kind: 'worklog', at: w.started })),
  ];
  const ev: TicketEvidence = {
    key: spec.key,
    exists: spec.exists ?? true,
    projectKey: spec.projectKey ?? spec.key.split('-')[0]!,
    reopenedInPeriod: spec.reopenedInPeriod ?? false,
    footprints,
    worklogs,
  };
  const epic = spec.epicKey === undefined ? (ev.projectKey === 'CHK' ? 'CHK-100' : undefined) : spec.epicKey ?? undefined;
  if (epic !== undefined) ev.epicKey = epic;
  if (spec.resolvedAt !== undefined) ev.resolvedAt = spec.resolvedAt;
  return ev;
}

function ticketMap(specs: TicketSpec[]): Record<string, TicketEvidence> {
  const out: Record<string, TicketEvidence> = {};
  for (const s of specs) {
    if (out[s.key]) throw new Error(`trap context: ticket ${s.key} defined twice`);
    out[s.key] = ticket(s);
  }
  return out;
}

function ledgerRow(invoiceId: string, lineId: string, personKey: string, ticketKey: string,
  periodStart: IsoDate, periodEnd: IsoDate, paidCents: number): LedgerEntry {
  return { invoiceId, lineId, personKey, ticketKey, periodStart, periodEnd, paidCents: c(paidCents) };
}

function lineByNo(lines: readonly InvoiceLine[], lineNo: number): InvoiceLine {
  const l = lines.find((x) => x.lineNo === lineNo);
  if (!l) throw new Error(`trap context: parsed invoice has no line ${lineNo}`);
  return l;
}

function ctx(header: InvoiceHeader, over: Partial<TrapRuleContext> = {}): TrapRuleContext {
  return {
    invoice: header,
    sow: sow(),
    ledger: [],
    tickets: {},
    counts: {},
    enabled: DEFAULT_ENABLED,
    ...over,
  };
}

function setup(build: TrapSetup['build'], submittedAt: IsoInstant = TRAP_SUBMITTED_AT): TrapSetup {
  return { submittedAt, build };
}

// ---------------------------------------------------------------------------------------------
// T18 data is generated: 200 lines, each a distinct person+ticket pair.

/** Line n (1..200): odd n is alice (dev, $120) on CHK-((n+1)/2), even n is bob (qa, $90) on CHK-(n/2); 1 h each. */
export function t18Row(n: number): { person: string; role: string; ticket: string; rate: string; amount: string } {
  const k = Math.ceil(n / 2);
  return n % 2 === 1
    ? { person: 'alice', role: 'dev', ticket: `CHK-${k}`, rate: '120.00', amount: '120.00' }
    : { person: 'bob', role: 'qa', ticket: `CHK-${k}`, rate: '90.00', amount: '90.00' };
}

// ---------------------------------------------------------------------------------------------
// The twenty traps

export const TRAP_SETUPS: Record<string, TrapSetup> = {
  // Two people on one ticket in one period, plus a third person's overlapping ledger row on the
  // same ticket: BILLED_TWICE keys on person+ticket, so nothing is billed twice.
  T01: setup((h) => ctx(h, {
    tickets: ticketMap([{ key: 'CHK-1', work: [{ person: 'alice', minutes: 480 }, { person: 'bob', minutes: 360 }, { person: 'carol', minutes: 240, started: '2026-10-20T09:00:00.000Z', created: '2026-10-20T17:00:00.000Z' }] }]),
    ledger: [ledgerRow('inv-t01-prior', 'prior-1', 'carol', 'CHK-1', '2026-10-16', '2026-11-15', 48_000)],
  })),

  // October (10-01..10-31) and November (11-01..11-30) touch but do not overlap.
  T02: setup((h) => ctx(h, {
    tickets: ticketMap([
      { key: 'CHK-1', work: [{ person: 'alice', minutes: 480 }] },
      { key: 'CHK-2', work: [{ person: 'bob', minutes: 240 }] },
    ]),
    ledger: [
      ledgerRow('inv-t02-oct', 'oct-1', 'alice', 'CHK-1', '2026-10-01', '2026-10-31', 96_000),
      ledgerRow('inv-t02-oct', 'oct-2', 'bob', 'CHK-2', '2026-10-01', '2026-10-31', 36_000),
    ],
  })),

  // A mid-month prior cycle (10-16..11-15) and a one-day overlap (10-02..11-01, inclusive end).
  // Line 3 is a different person on CHK-2, so it is not billed twice.
  T03: setup((h) => ctx(h, {
    tickets: ticketMap([
      { key: 'CHK-1', work: [{ person: 'alice', minutes: 480 }] },
      { key: 'CHK-2', work: [{ person: 'bob', minutes: 240 }, { person: 'alice', minutes: 120 }] },
    ]),
    ledger: [
      ledgerRow('inv-t03-prior', 'prior-1', 'alice', 'CHK-1', '2026-10-16', '2026-11-15', 96_000),
      ledgerRow('inv-t03-prior', 'prior-2', 'bob', 'CHK-2', '2026-10-02', '2026-11-01', 36_000),
    ],
  })),

  // Card rates dev $120, qa $90. Equal and below are fine; one cent above drifts.
  T04: setup((h) => ctx(h, {
    tickets: ticketMap([
      { key: 'CHK-1', work: [{ person: 'alice', minutes: 480 }] },
      { key: 'CHK-2', work: [{ person: 'carol', minutes: 480 }] },
      { key: 'CHK-3', work: [{ person: 'bob', minutes: 480 }] },
    ]),
  })),

  // alice and carol are on the roster as 'dev'; lines 1 and 2 bill them as 'devv', a role with no
  // card rate. The typo neither escapes the card nor punishes: the person's roster role is checked.
  T05: setup((h) => ctx(h, {
    tickets: ticketMap([
      { key: 'CHK-1', work: [{ person: 'alice', minutes: 480 }] },
      { key: 'CHK-2', work: [{ person: 'bob', minutes: 240 }] },
      { key: 'CHK-3', work: [{ person: 'carol', minutes: 480 }] },
    ]),
  })),

  // realSiteRules on. CHK-6 resolved in September but reopened in the period; CHK-7 resolved one
  // millisecond before the period and not reopened; CHK-8 resolved at the first instant of the period.
  T06: setup((h) => ctx(h, {
    enabled: REAL_SITE_ENABLED,
    tickets: ticketMap([
      { key: 'CHK-6', resolvedAt: '2026-09-15T12:00:00.000Z', reopenedInPeriod: true, work: [{ person: 'alice', minutes: 480 }] },
      { key: 'CHK-7', resolvedAt: '2026-10-31T23:59:59.999Z', reopenedInPeriod: false, work: [{ person: 'bob', minutes: 240 }] },
      { key: 'CHK-8', resolvedAt: '2026-11-01T00:00:00.000Z', reopenedInPeriod: false, work: [{ person: 'alice', minutes: 120 }] },
    ]),
  })),

  // Each comparator exactly at its threshold passes; M4 is one over and fails.
  T07: setup((h) => ctx(h, {
    sow: sow({ milestones: [
      milestone('M1', 240_000, '<=', 5),
      milestone('M2', 150_000, '>=', 10),
      milestone('M3', 100_000, '=', 0),
      milestone('M4', 50_000, '<=', 5),
    ] }),
    counts: { M1: 5, M2: 10, M3: 0, M4: 6 },
  })),

  // Cap $2,640.00: paid ledger $960 + this invoice $960 + $720 = $2,640 exactly.
  T08: setup((h) => ctx(h, {
    sow: sow({ capCents: c(264_000) }),
    tickets: ticketMap([
      { key: 'CHK-1', work: [{ person: 'alice', minutes: 480 }] },
      { key: 'CHK-2', work: [{ person: 'bob', minutes: 480 }] },
    ]),
    ledger: [ledgerRow('inv-t08-oct', 'oct-1', 'alice', 'CHK-9', '2026-10-01', '2026-10-31', 96_000)],
  })),

  // Submitted 2026-12-01T09:00:00.000Z, grace ends 12-03 23:59:59.999Z, so the cutoff is the
  // submit instant. A worklog created at that exact millisecond is on time; one created later
  // inside the same second is late.
  T09: setup((h) => ctx(h, {
    tickets: ticketMap([
      { key: 'CHK-1', work: [{ person: 'alice', minutes: 480, started: '2026-11-30T09:00:00.000Z', created: '2026-12-01T09:00:00.000Z' }] },
      { key: 'CHK-2', work: [
        { person: 'bob', minutes: 180, started: '2026-11-20T09:00:00.000Z', created: '2026-11-20T17:00:00.000Z' },
        { person: 'bob', minutes: 60, started: '2026-11-30T14:00:00.000Z', created: '2026-12-01T09:00:00.999Z' },
      ] },
    ]),
  })),

  // Submitted 2026-12-05, after the grace cutoff (11-30 + 3 days, end of day = 12-03 23:59:59.999Z),
  // so the grace day is the binding cutoff.
  T10: setup((h) => ctx(h, {
    tickets: ticketMap([
      { key: 'CHK-1', work: [{ person: 'alice', minutes: 480, started: '2026-11-30T09:00:00.000Z', created: '2026-12-03T23:59:59.999Z' }] },
      { key: 'CHK-2', work: [{ person: 'bob', minutes: 120, started: '2026-11-30T10:00:00.000Z', created: '2026-12-04T00:00:00.000Z' }] },
    ]),
  }), '2026-12-05T10:00:00.000Z'),

  // A zero-hour line at the card rate is a valid $0 line.
  T11: setup((h) => ctx(h, {
    tickets: ticketMap([
      { key: 'CHK-1', work: [{ person: 'alice', minutes: 30 }] },
      { key: 'CHK-2', work: [{ person: 'bob', minutes: 60 }] },
    ]),
  })),

  // CHK-999 is not in the evidence at all; CHK-404 came back from Jira as not existing; OPS-1
  // exists in a project outside the SOW. CHK-1 is the in-scope control.
  T12: setup((h) => ctx(h, {
    tickets: ticketMap([
      { key: 'CHK-404', exists: false, epicKey: null, work: [] },
      { key: 'OPS-1', work: [{ person: 'alice', minutes: 120 }] },
      { key: 'CHK-1', work: [{ person: 'alice', minutes: 60 }] },
    ]),
  })),

  // Evidence and ledger use upper-case keys, as jira/evidence.ts writes them.
  T13: setup((h) => ctx(h, {
    tickets: ticketMap([
      { key: 'CHK-1', work: [{ person: 'alice', minutes: 480 }] },
      { key: 'CHK-2', work: [{ person: 'bob', minutes: 240 }] },
      { key: 'CHK-3', work: [{ person: 'alice', minutes: 120 }] },
    ]),
    ledger: [ledgerRow('inv-t13-prior', 'prior-1', 'alice', 'CHK-3', '2026-10-16', '2026-11-15', 24_000)],
  })),

  T14: setup((h) => ctx(h, {
    tickets: ticketMap([
      { key: 'CHK-1', work: [{ person: 'alice', minutes: 480 }] },
      { key: 'CHK-2', work: [{ person: 'bob', minutes: 240 }] },
      { key: 'CHK-3', work: [{ person: 'bob', minutes: 120 }] },
    ]),
  })),

  T15: setup((h) => ctx(h, {
    sow: sow({ milestones: [milestone('M1', 240_000, '<=', 5)] }),
    counts: { M1: 3 },
    tickets: ticketMap([
      { key: 'CHK-1', work: [{ person: 'alice', minutes: 480 }] },
      { key: 'CHK-2', work: [{ person: 'bob', minutes: 120 }] },
    ]),
  })),

  // M1 and M2 share one JQL, so their counts are equal (4); thresholds differ. Counts are keyed by
  // milestone id, and BILLED_TWICE keys on the milestone id, not on the JQL.
  T16: setup((h) => {
    const jql = 'project = CHK AND priority = Sev-1 AND statusCategory != Done';
    return ctx(h, {
      sow: sow({ milestones: [milestone('M1', 240_000, '<=', 5, jql), milestone('M2', 120_000, '<=', 3, jql)] }),
      counts: { M1: 4, M2: 4 },
    });
  }),

  // bob starts the day after the period; carol starts on its last day; dave left before it; erin
  // is not on the roster at all.
  T17: setup((h) => ctx(h, {
    sow: sow({ roster: [
      roster('alice', 'dev'),
      roster('bob', 'qa', '2026-12-01'),
      roster('carol', 'dev', '2026-11-30'),
      roster('dave', 'qa', '2026-01-01', '2026-10-31'),
    ] }),
    tickets: ticketMap([
      { key: 'CHK-1', work: [{ person: 'alice', minutes: 480 }] },
      { key: 'CHK-2', work: [{ person: 'bob', minutes: 240 }] },
      { key: 'CHK-3', work: [{ person: 'carol', minutes: 120, started: '2026-11-30T09:00:00.000Z', created: '2026-11-30T17:00:00.000Z' }] },
      { key: 'CHK-4', work: [{ person: 'dave', minutes: 120 }] },
      { key: 'CHK-5', work: [{ person: 'erin', minutes: 60 }] },
    ]),
  })),

  T18: setup((h) => {
    const specs: TicketSpec[] = [];
    for (let k = 1; k <= 100; k++) {
      specs.push({ key: `CHK-${k}`, work: [{ person: 'alice', minutes: 60 }, { person: 'bob', minutes: 60 }] });
    }
    return ctx(h, { tickets: ticketMap(specs) });
  }),

  T19: setup((h) => ctx(h, {
    sow: sow({ milestones: [milestone('M1', 240_000, '<=', 5)] }),
    counts: { M1: 2 },
    tickets: ticketMap([
      { key: 'CHK-1', work: [{ person: 'alice', minutes: 960 }] },
      { key: 'CHK-2', work: [{ person: 'bob', minutes: 240 }] },
    ]),
  })),

  // The original November invoice (inv-t20-original) paid alice on CHK-1 and credited bob's CHK-2
  // line in full (a credit writes no ledger row). The vendor resubmits as INV-T20-R: re-billing the
  // credited work is not billed twice, re-billing the paid work is. Line 3 was already released on
  // INV-T20-R itself (a RECHECK after RELEASE re-runs the match), and a ledger row carrying this
  // invoice's own id never flags it.
  T20: setup((h, lines) => ctx(h, {
    tickets: ticketMap([
      { key: 'CHK-1', work: [{ person: 'alice', minutes: 480 }] },
      { key: 'CHK-2', work: [{ person: 'bob', minutes: 240 }] },
      { key: 'CHK-3', work: [{ person: 'alice', minutes: 120 }] },
    ]),
    ledger: [
      ledgerRow('inv-t20-original', 'orig-1', 'alice', 'CHK-1', '2026-11-01', '2026-11-30', 96_000),
      ledgerRow(h.invoiceId, lineByNo(lines, 3).id, 'alice', 'CHK-3', h.periodStart, h.periodEnd, 24_000),
    ],
  })),
};
