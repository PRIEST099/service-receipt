// Own-data check (DECISIONS.md OWN-1): "check an invoice built from this project's last N days of worklogs".
//
// The admin names a Jira project, a period (default the last 30 days) and one hourly rate. The app reads that
// project's worklogs as the app (paged, capped at OWN_DATA_MAX_WORKLOGS worklogs and a time budget), builds the
// roster from the worklog authors by Atlassian account (names from Jira), a vendor and SOW "Your team (own-data
// check)" scoped to that project, drafts the invoice with invoiceFromWorklogs (one line per person per ticket),
// stores it like any other invoice (no Jira request: issue_key NULL, source 'own-data', demo = 0) and queues the
// real match, which runs every rule against real Jira evidence. Nothing is written to Jira, and nothing of the
// demo vendor is touched: everything lives under its own vendor id, and "Clear" deletes exactly that vendor.
//
// What this proves and what it cannot: the roster, rates and scope are built from the same worklogs, so the
// contract rules (not on roster, rate drift, out of scope, cap) pass by construction. What the check shows is the
// engine running on the site's own tickets, with every person matched by account, never by name.
import { route } from '@forge/api';
import { MAX_BYTES, MAX_LINES, parseInvoiceCsv } from '../core/csv';
import { hashId, sha256Hex } from '../core/ids';
import { pendingLine } from '../core/lineMachine';
import { formatCents, parseMoneyCents, sumCents } from '../core/money';
import { invoiceTotals } from '../core/totals';
import type { Cents, IsoDate, IsoInstant, LineState, Period, RealWorklog } from '../core/types';
import { invoiceFromWorklogs } from '../core/worklogInvoice';
import { ok, type JiraCall } from '../jira/client';
import { jiraInstant } from '../jira/evidence';
import type { PersonRef, Ports } from '../ports';

export const OWN_DATA_VENDOR_ID = 'own-data-check';
export const OWN_DATA_SOW_ID = 'own-data-sow';
export const OWN_DATA_VENDOR_NAME = 'Your team (own-data check)';
export const OWN_DATA_ROLE = 'Team member';
export const OWN_DATA_MAX_WORKLOGS = 300;
/** The read stops after this long, so the resolver (25 s) has time left to store the invoice. */
export const OWN_DATA_BUDGET_MS = 12_000;
export const OWN_DATA_MAX_DAYS = 90;
export const PROJECT_KEY_RE = /^[A-Z][A-Z0-9_]{1,9}$/;

/** What the admin page remembers about the last check (KVS `own-data`). */
export interface OwnDataMeta {
  invoiceId: string;
  invoiceNumber: string;
  projectKey: string;
  period: Period;
  rateCents: number;
  startedAt: IsoInstant;
  worklogsRead: number;
  issuesRead: number;
  /** Why the read stopped early, if it did. */
  capped: string | null;
  /** Person groups beyond the 200-line invoice limit that were left out. */
  linesLeftOut: number;
  people: { personKey: string; displayName: string; worklogs: number }[];
}

export interface OwnDataDeps {
  /** asApp: reads the project's worklogs. */
  appJira: JiraCall;
  /** asUser: checks the admin can browse the project before anything is read as the app. */
  userJira: JiraCall;
  getMeta: () => Promise<OwnDataMeta | null>;
  saveMeta: (m: OwnDataMeta | null) => Promise<void>;
  /** Monotonic milliseconds for the read budget. */
  elapsedMs?: () => number;
}

export interface ProjectWorklog {
  ticketKey: string;
  accountId: string;
  displayName: string;
  minutes: number;
  started: IsoInstant;
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

function addDays(day: IsoDate, n: number): IsoDate {
  const d = new Date(`${day}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Period of `days` UTC days ending on the day of `now`. */
export function ownDataPeriod(now: IsoInstant, days: number): Period {
  const end = now.slice(0, 10);
  return { start: addDays(end, -(days - 1)), end };
}

/** One worklog JSON -> a ProjectWorklog, or null when it is unusable or outside the period. */
function toWorklog(ticketKey: string, w: Json, period: Period): ProjectWorklog | null {
  const author = obj(w['author']);
  const accountId = typeof author['accountId'] === 'string' ? (author['accountId'] as string) : '';
  const started = jiraInstant(w['started']);
  const seconds = Number(w['timeSpentSeconds']);
  if (!accountId || !started || !Number.isFinite(seconds) || seconds <= 0) return null;
  const day = started.slice(0, 10);
  if (day < period.start || day > period.end) return null;
  const displayName = typeof author['displayName'] === 'string' && author['displayName'] ? (author['displayName'] as string) : accountId;
  return { ticketKey, accountId, displayName, minutes: Math.round(seconds / 60), started };
}

/**
 * Reads the project's worklogs started in the period, as the app: a JQL search for issues with a worklog
 * in the period (paged), then each issue's worklogs (the embedded list when it is complete, otherwise the
 * worklog endpoint filtered by start time, paged). Stops at `max` worklogs or when the budget runs out.
 */
export async function readProjectWorklogs(
  jira: JiraCall,
  projectKey: string,
  period: Period,
  opts: { max?: number; budgetMs?: number; elapsedMs?: () => number } = {},
): Promise<{ worklogs: ProjectWorklog[]; issuesRead: number; capped: string | null; error: string | null }> {
  const max = opts.max ?? OWN_DATA_MAX_WORKLOGS;
  const budget = opts.budgetMs ?? OWN_DATA_BUDGET_MS;
  const t0 = Date.now();
  const elapsed = opts.elapsedMs ?? (() => Date.now() - t0);
  const worklogs: ProjectWorklog[] = [];
  let issuesRead = 0;
  const after = Date.parse(`${period.start}T00:00:00.000Z`) - 1;
  const before = Date.parse(`${period.end}T23:59:59.999Z`) + 1;
  const jql = `project = "${projectKey}" AND worklogDate >= "${period.start}" AND worklogDate <= "${period.end}" ORDER BY key ASC`;
  let nextPageToken: string | undefined;
  for (let page = 0; page < 40; page++) {
    if (elapsed() > budget) return { worklogs, issuesRead, capped: 'time budget reached', error: null };
    const body: Json = { jql, maxResults: 50, fields: ['worklog'] };
    if (nextPageToken) body['nextPageToken'] = nextPageToken;
    const r = await jira('POST', route`/rest/api/3/search/jql`, body);
    if (!ok(r)) return { worklogs, issuesRead, capped: null, error: `Jira search failed (HTTP ${r.status})` };
    const b = obj(r.body);
    for (const issue of arr(b['issues']).map(obj)) {
      if (elapsed() > budget) return { worklogs, issuesRead, capped: 'time budget reached', error: null };
      const key = String(issue['key'] ?? '').toUpperCase();
      if (!/^[A-Z][A-Z0-9_]+-[1-9][0-9]*$/.test(key)) continue;
      issuesRead += 1;
      const wl = obj(obj(issue['fields'])['worklog']);
      let list = arr(wl['worklogs']);
      if (Number(wl['total'] ?? 0) > list.length) {
        list = [];
        for (let startAt = 0; startAt < 5000; ) {
          const p = await jira('GET', route`/rest/api/3/issue/${key}/worklog?startedAfter=${after}&startedBefore=${before}&startAt=${startAt}&maxResults=1000`);
          if (!ok(p)) break;
          const pb = obj(p.body);
          const got = arr(pb['worklogs']);
          list.push(...got);
          startAt += got.length;
          if (got.length === 0 || startAt >= Number(pb['total'] ?? 0)) break;
        }
      }
      for (const w of list) {
        const x = toWorklog(key, obj(w), period);
        if (!x) continue;
        if (worklogs.length >= max) return { worklogs, issuesRead, capped: `first ${max} worklogs`, error: null };
        worklogs.push(x);
      }
    }
    nextPageToken = typeof b['nextPageToken'] === 'string' ? (b['nextPageToken'] as string) : undefined;
    if (!nextPageToken) break;
  }
  return { worklogs, issuesRead, capped: null, error: null };
}

/** Roster key for an account: the account id itself (it fits the 80-character column), else a hash of it. */
export function ownPersonKey(accountId: string): string {
  const k = accountId.normalize('NFC');
  return k.length <= 80 && /^[A-Za-z0-9][A-Za-z0-9:_-]*$/.test(k) ? k : `acct-${hashId([k], 32)}`;
}

export type OwnDataStart =
  | { status: 'ok'; meta: OwnDataMeta }
  | { status: 'invalid' | 'forbidden' | 'empty' | 'error'; message: string };

export interface OwnDataInput {
  projectKey: unknown;
  days?: unknown;
  rate?: unknown;
  actorAccountId: string;
}

/** Validates the input, reads the worklogs, replaces any earlier own-data check and queues the match. */
export async function startOwnDataCheck(ports: Ports, deps: OwnDataDeps, input: OwnDataInput): Promise<OwnDataStart> {
  const projectKey = String(input.projectKey ?? '').trim().toUpperCase();
  if (!PROJECT_KEY_RE.test(projectKey)) return { status: 'invalid', message: 'Enter a Jira project key, for example CHK.' };
  const days = input.days === undefined || input.days === '' ? 30 : Number(input.days);
  if (!Number.isInteger(days) || days < 1 || days > OWN_DATA_MAX_DAYS) return { status: 'invalid', message: `The period is a whole number of days from 1 to ${OWN_DATA_MAX_DAYS}.` };
  const rateCents = parseMoneyCents(String(input.rate ?? '100').trim());
  if (rateCents === null || rateCents <= 0 || rateCents > 1_000_000) return { status: 'invalid', message: 'The hourly rate is an amount above 0 and up to $10,000, for example 120 or 120.50.' };

  const perm = await deps.userJira('GET', route`/rest/api/3/mypermissions?projectKey=${projectKey}&permissions=BROWSE_PROJECTS`);
  const canBrowse = ok(perm) && obj(obj(obj(perm.body)['permissions'])['BROWSE_PROJECTS'])['havePermission'] === true;
  if (!canBrowse) return { status: 'forbidden', message: `You cannot browse project ${projectKey}, or it does not exist. The check reads only projects you can see.` };

  const now = ports.clock.now();
  const period = ownDataPeriod(now, days);
  const read = await readProjectWorklogs(deps.appJira, projectKey, period, deps.elapsedMs ? { elapsedMs: deps.elapsedMs } : {});
  if (read.error) return { status: 'error', message: `${read.error}. Nothing was changed.` };
  if (read.worklogs.length === 0) {
    return { status: 'empty', message: `No worklogs were started in ${projectKey} between ${period.start} and ${period.end}, so there is nothing to invoice. Try a longer period.` };
  }

  // Roster by account. Names come from Jira.
  const byAccount = new Map<string, { personKey: string; displayName: string; worklogs: number }>();
  for (const w of read.worklogs) {
    const p = byAccount.get(w.accountId) ?? { personKey: ownPersonKey(w.accountId), displayName: w.displayName, worklogs: 0 };
    p.worklogs += 1;
    byAccount.set(w.accountId, p);
  }
  const real: RealWorklog[] = read.worklogs.map((w) => ({ ticketKey: w.ticketKey, personKey: byAccount.get(w.accountId)!.personKey, role: OWN_DATA_ROLE, minutes: w.minutes, started: w.started }));
  const rates: Record<string, Cents> = Object.create(null) as Record<string, Cents>;
  rates[OWN_DATA_ROLE] = rateCents as Cents;
  const invoiceNumber = `OWN-${projectKey}-${period.end.replace(/-/g, '')}`;
  const csv = invoiceFromWorklogs(real, rates, period, { invoiceNumber });
  const parsed = parseInvoiceCsv(csv, { maxLines: MAX_LINES, maxBytes: MAX_BYTES, vendorId: OWN_DATA_VENDOR_ID, submittedAt: now });
  if (!parsed.header || parsed.lines.length === 0) return { status: 'error', message: 'The worklogs could not be turned into invoice lines. Nothing was changed.' };
  const groups = new Set(real.map((w) => `${w.ticketKey}\u0000${w.personKey}`)).size;
  const header = parsed.header;
  const invoiced = sumCents(parsed.lines.map((l) => l.invoicedCents));

  // Replace any earlier own-data check; the demo vendor is never touched.
  await ports.repo.resetVendorData(OWN_DATA_VENDOR_ID);
  await ports.repo.saveVendor({ id: OWN_DATA_VENDOR_ID, name: OWN_DATA_VENDOR_NAME, demo: false }, now);
  const people: PersonRef[] = [...byAccount.entries()].map(([accountId, p]) => ({ personKey: p.personKey, displayName: p.displayName, accountId }));
  await ports.repo.saveSow({
    sow: {
      id: OWN_DATA_SOW_ID,
      capCents: invoiced, // the cap is the invoice itself: the check is about attribution, not budget
      graceDays: 3,
      scope: { projects: [projectKey], epics: [] },
      rates,
      roster: people.map((p) => ({ personKey: p.personKey, role: OWN_DATA_ROLE, accountId: p.accountId!, activeFrom: period.start })),
      milestones: [],
    },
    vendorId: OWN_DATA_VENDOR_ID,
    name: `Own-data check: ${projectKey}`,
    activeFrom: period.start,
    people,
    demo: false,
  });
  const lines = parsed.lines.map(pendingLine);
  await ports.repo.appendAudit({
    id: hashId([header.invoiceId, 'OWN_DATA_CHECK', now], 40),
    at: now,
    actor: input.actorAccountId,
    actorType: 'user',
    invoiceId: header.invoiceId,
    event: 'OWN_DATA_CHECK',
    detail: { projectKey, period, worklogs: read.worklogs.length, lines: lines.length, capped: read.capped },
  });
  await ports.repo.saveSource(header.invoiceId, csv, parsed.skipped);
  await ports.repo.replaceLines(header.invoiceId, lines);
  await ports.repo.saveInvoiceRow({
    header,
    state: 'RECEIVED',
    sowId: OWN_DATA_SOW_ID,
    issueKey: null,
    source: 'own-data',
    csvSha256: sha256Hex(csv),
    matchSeq: 0,
    linesTotal: lines.length,
    linesDone: 0,
    createdBy: input.actorAccountId,
    matchedAt: null,
    closedAt: null,
    demo: false,
  });
  await ports.queue.push('match-q', { invoiceId: header.invoiceId });
  const meta: OwnDataMeta = {
    invoiceId: header.invoiceId,
    invoiceNumber: header.invoiceNumber,
    projectKey,
    period,
    rateCents,
    startedAt: now,
    worklogsRead: read.worklogs.length,
    issuesRead: read.issuesRead,
    capped: read.capped,
    linesLeftOut: Math.max(0, groups - lines.length),
    people: [...byAccount.values()].sort((a, b) => b.worklogs - a.worklogs || (a.displayName < b.displayName ? -1 : 1)),
  };
  await deps.saveMeta(meta);
  return { status: 'ok', meta };
}

export interface OwnDataSummary {
  meta: OwnDataMeta;
  state: string;
  linesDone: number;
  linesTotal: number;
  invoiced: string;
  disputed: string;
  counts: Record<LineState, number>;
  flagged: { lineNo: number; person: string; ticketKey: string | null; amount: string; disputed: string; reasons: string[] }[];
  /** A few clean lines with the evidence that cleared them, to show how each person was matched. */
  cleanSamples: { lineNo: number; person: string; ticketKey: string | null; why: string }[];
}

/** The receipt summary of the last own-data check, or null when none exists (or it was cleared). */
export async function ownDataSummary(ports: Pick<Ports, 'repo'>, meta: OwnDataMeta | null): Promise<OwnDataSummary | null> {
  if (!meta) return null;
  const row = await ports.repo.getInvoiceRow(meta.invoiceId);
  const snap = row ? await ports.repo.getInvoice(meta.invoiceId) : null;
  if (!row || !snap) return null;
  const names = new Map(meta.people.map((p) => [p.personKey, p.displayName]));
  const readable = (text: string): string => {
    let out = text;
    for (const [key, name] of names) out = out.split(key).join(name);
    return out;
  };
  const counts: Record<LineState, number> = { PENDING: 0, CLEAN: 0, FLAGGED: 0, CONTESTED: 0, REJECTED: 0, SETTLED: 0 };
  for (const l of snap.lines) counts[l.state] += 1;
  const sorted = [...snap.lines].sort((a, b) => a.lineNo - b.lineNo);
  const person = (k?: string): string => (k ? (names.get(k) ?? k) : '');
  const t = invoiceTotals(snap);
  return {
    meta,
    state: row.state,
    linesDone: row.linesDone,
    linesTotal: row.linesTotal,
    invoiced: formatCents(t.invoicedCents),
    disputed: formatCents(t.disputedCents),
    counts,
    flagged: sorted
      .filter((l) => l.state === 'FLAGGED')
      .slice(0, 50)
      .map((l) => ({
        lineNo: l.lineNo,
        person: person(l.personKey),
        ticketKey: l.ticketKey ?? null,
        amount: formatCents(l.invoicedCents),
        disputed: formatCents(l.disputedCents),
        reasons: l.verdicts.filter((v) => v.status !== 'SUPPORTED').map((v) => readable(v.message)),
      })),
    cleanSamples: sorted
      .filter((l) => l.state === 'CLEAN')
      .slice(0, 5)
      .map((l) => ({ lineNo: l.lineNo, person: person(l.personKey), ticketKey: l.ticketKey ?? null, why: readable(l.verdicts.find((v) => v.rule === 'NO_FOOTPRINT')?.message ?? '') })),
  };
}

/** Deletes the own-data vendor's rows and forgets the check. The demo vendor is untouched. */
export async function clearOwnDataCheck(ports: Pick<Ports, 'repo'>, deps: Pick<OwnDataDeps, 'saveMeta'>): Promise<{ invoices: number }> {
  const out = await ports.repo.resetVendorData(OWN_DATA_VENDOR_ID);
  await deps.saveMeta(null);
  return out;
}
