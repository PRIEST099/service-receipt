// EvidencePort over Jira REST, run asApp from the match worker (ARCHITECTURE.md section 5, "Match
// worker"). It turns issues, comments, worklogs and changelogs into the TicketEvidence the rules
// read, counts each milestone's JQL, and gathers same-epic siblings for Fair-Pay.
//
// People are roster entries. A person with an Atlassian account is matched ONLY by that account:
// worklog author, comment author, changelog author and assignee (DECISIONS.md ATTR-1); text that
// names them never counts. Only demo-seeded people (an alias and no account) are matched by alias
// (whole word, any case) in worklog comments, comments and labels, because the demo creates no
// users (section 7, "Honesty"). Every footprint and worklog carries `matchedBy`, so each verdict can
// say how the person was matched. Every person key is NFC-normalised (REV-12).
import { route } from '@forge/api';
import { JIRA_KEY_RE } from '../core/csv';
import { asciiUpper } from '../core/ids';
import type { CounterEvidenceInput, Footprint, InvoiceHeader, IsoInstant, MatchedBy, TicketEvidence, Worklog } from '../core/types';
import type { EvidencePort, PersonRef } from '../ports';
import { ok, type JiraCall } from './client';

export const ISSUE_FIELDS = ['project', 'parent', 'issuetype', 'assignee', 'resolutiondate', 'labels', 'comment', 'worklog', 'created'];
/** issue/bulkfetch takes at most 100 keys per call. */
export const BULK_MAX = 100;
/** A milestone count pages issue ids up to this many; beyond it the count is null (never passes). */
export const COUNT_MAX = 1000;
export const SIBLINGS_MAX = 100;

// ---------------------------------------------------------------------------------------------
// Small parsers for Jira JSON (untyped: every access is checked).

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

/** Jira timestamps ('2026-11-17T09:30:00.000+0000', '...Z', '...+01:00') -> ISO instant with 'Z'. */
export function jiraInstant(v: unknown): IsoInstant | undefined {
  if (typeof v !== 'string') return undefined;
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:?\d{2})?$/.exec(v.trim());
  if (!m) return undefined;
  const ms = (m[5] ?? '').slice(0, 3).padEnd(3, '0');
  let tz = m[6] ?? 'Z';
  if (tz !== 'Z' && !tz.includes(':')) tz = `${tz.slice(0, 3)}:${tz.slice(3)}`;
  const d = new Date(`${m[1]}T${m[2]}:${m[3]}:${m[4] ?? '00'}.${ms}${tz}`);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

/** Plain text of an ADF document (or a string body). */
export function adfText(node: unknown): string {
  if (typeof node === 'string') return node;
  const n = obj(node);
  let out = typeof n['text'] === 'string' ? (n['text'] as string) : '';
  for (const c of arr(n['content'])) out += ` ${adfText(c)}`;
  return out.trim();
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Who a Jira account or a piece of text belongs to, among the roster people. `byAccount` knows only
 * people with an account; `inText` and `byLabel` know only people with an alias and NO account
 * (demo-seeded), so a real person is never matched by their name in someone else's text.
 */
export function personMatcher(people: readonly PersonRef[]): {
  byAccount(accountId: unknown): string | undefined;
  inText(text: string): string[];
  byLabel(label: string): string | undefined;
} {
  const accounts = new Map<string, string>();
  const aliases: { re: RegExp; alias: string; personKey: string }[] = [];
  for (const p of people) {
    const key = p.personKey.normalize('NFC');
    if (p.accountId) {
      accounts.set(p.accountId, key);
      continue;
    }
    const alias = p.alias?.trim();
    if (alias) aliases.push({ re: new RegExp(`(^|[^\\p{L}\\p{N}_-])${escapeRe(alias)}($|[^\\p{L}\\p{N}_-])`, 'iu'), alias: alias.toLowerCase(), personKey: key });
  }
  return {
    byAccount: (accountId) => (typeof accountId === 'string' ? accounts.get(accountId) : undefined),
    inText: (text) => [...new Set(aliases.filter((a) => a.re.test(text)).map((a) => a.personKey))],
    byLabel: (label) => aliases.find((a) => a.alias === label.trim().toLowerCase())?.personKey,
  };
}

const dayStart = (d: string): number => Date.parse(`${d}T00:00:00.000Z`);
const dayEnd = (d: string): number => Date.parse(`${d}T23:59:59.999Z`);

// ---------------------------------------------------------------------------------------------

export function createJiraEvidence(call: JiraCall): EvidencePort {
  async function fetchAll(path: (startAt: number) => ReturnType<typeof route>, listKey: string, first: unknown[], total: number): Promise<unknown[]> {
    const out = [...first];
    while (out.length < total) {
      const r = await call('GET', path(out.length));
      if (!ok(r)) break;
      const page = arr(obj(r.body)[listKey]);
      if (page.length === 0) break;
      out.push(...page);
    }
    return out;
  }

  async function changelogs(issueIds: string[]): Promise<Map<string, Json[]>> {
    const out = new Map<string, Json[]>();
    if (issueIds.length === 0) return out;
    let nextPageToken: string | undefined;
    for (let page = 0; page < 50; page++) {
      const body: Json = { issueIdsOrKeys: issueIds, fieldIds: ['status', 'resolution', 'assignee'], maxResults: 1000 };
      if (nextPageToken) body['nextPageToken'] = nextPageToken;
      const r = await call('POST', route`/rest/api/3/changelog/bulkfetch`, body);
      if (!ok(r)) throw new Error(`changelog bulkfetch failed with HTTP ${r.status}`);
      const b = obj(r.body);
      for (const log of arr(b['issueChangeLogs'])) {
        const l = obj(log);
        const id = String(l['issueId'] ?? '');
        out.set(id, [...(out.get(id) ?? []), ...arr(l['changeHistories']).map(obj)]);
      }
      nextPageToken = str(b['nextPageToken']);
      if (!nextPageToken) break;
    }
    return out;
  }

  async function fetchTickets(keys: string[], header: InvoiceHeader, people: readonly PersonRef[]): Promise<Record<string, TicketEvidence>> {
    const who = personMatcher(people);
    const tickets: Record<string, TicketEvidence> = {};
    const pStart = dayStart(header.periodStart);
    const pEnd = dayEnd(header.periodEnd);

    for (let i = 0; i < keys.length; i += BULK_MAX) {
      const chunk = keys.slice(i, i + BULK_MAX);
      const r = await call('POST', route`/rest/api/3/issue/bulkfetch`, { issueIdsOrKeys: chunk, fields: ISSUE_FIELDS, fieldsByKeys: false });
      if (!ok(r)) throw new Error(`issue bulkfetch failed with HTTP ${r.status}`);
      const issues = arr(obj(r.body)['issues']).map(obj);
      const logs = await changelogs(issues.map((x) => String(x['id'] ?? '')).filter(Boolean));

      for (const issue of issues) {
        const key = asciiUpper(String(issue['key'] ?? ''));
        if (!key) continue;
        const f = obj(issue['fields']);
        const created = jiraInstant(f['created']);
        const footprints: Footprint[] = [];
        const worklogs: Worklog[] = [];
        const history = logs.get(String(issue['id'] ?? '')) ?? [];

        // Assignee: the account, dated by the change that assigned it (else the issue's creation).
        const assignee = who.byAccount(obj(f['assignee'])['accountId']);
        if (assignee) {
          const assignedTo = String(obj(f['assignee'])['accountId']);
          const when = history
            .filter((h) => arr(h['items']).some((it) => obj(it)['field'] === 'assignee' && obj(it)['to'] === assignedTo))
            .map((h) => jiraInstant(h['created']))
            .filter((x): x is string => !!x)
            .sort()
            .pop();
          const at = when ?? created;
          if (at) footprints.push({ personKey: assignee, kind: 'assignee', at, matchedBy: 'account' });
        }
        // Demo sites: a label equal to a person's alias marks them as holding the ticket.
        for (const label of arr(f['labels'])) {
          const p = typeof label === 'string' ? who.byLabel(label) : undefined;
          if (p && created && !footprints.some((x) => x.personKey === p && x.kind === 'assignee')) footprints.push({ personKey: p, kind: 'assignee', at: created, matchedBy: 'name' });
        }

        // Comments.
        const commentField = obj(f['comment']);
        const comments = await fetchAll(
          (startAt) => route`/rest/api/3/issue/${key}/comment?startAt=${startAt}&maxResults=100`,
          'comments',
          arr(commentField['comments']),
          Number(commentField['total'] ?? 0),
        );
        for (const c of comments.map(obj)) {
          const at = jiraInstant(c['created']);
          if (!at) continue;
          const author = who.byAccount(obj(c['author'])['accountId']);
          const persons: [string, MatchedBy][] = author ? [[author, 'account']] : who.inText(adfText(c['body'])).map((p) => [p, 'name']);
          for (const [p, matchedBy] of persons) footprints.push({ personKey: p, kind: 'comment', at, matchedBy });
        }

        // Worklogs. The footprint is dated by `created`, which Jira sets and nobody can backdate.
        const wlField = obj(f['worklog']);
        const wls = await fetchAll(
          (startAt) => route`/rest/api/3/issue/${key}/worklog?startAt=${startAt}&maxResults=5000`,
          'worklogs',
          arr(wlField['worklogs']),
          Number(wlField['total'] ?? 0),
        );
        for (const w of wls.map(obj)) {
          const started = jiraInstant(w['started']);
          const wCreated = jiraInstant(w['created']);
          const seconds = Number(w['timeSpentSeconds']);
          if (!started || !wCreated || !Number.isFinite(seconds) || seconds < 0) continue;
          const author = who.byAccount(obj(w['author'])['accountId']);
          const persons: [string, MatchedBy][] = author ? [[author, 'account']] : who.inText(adfText(w['comment'])).map((p) => [p, 'name']);
          for (const [p, matchedBy] of persons) {
            worklogs.push({ personKey: p, minutes: Math.round(seconds / 60), started, created: wCreated, matchedBy });
            footprints.push({ personKey: p, kind: 'worklog', at: wCreated, matchedBy });
          }
        }

        // Transitions by a roster account, and reopening (resolution cleared) inside the period.
        let reopenedInPeriod = false;
        for (const h of history) {
          const at = jiraInstant(h['created']);
          if (!at) continue;
          const items = arr(h['items']).map(obj);
          const by = who.byAccount(obj(h['author'])['accountId']);
          if (by && items.some((it) => it['field'] === 'status' || it['fieldId'] === 'status')) footprints.push({ personKey: by, kind: 'transition', at, matchedBy: 'account' });
          const t = Date.parse(at);
          const cleared = items.some(
            (it) => (it['field'] === 'resolution' || it['fieldId'] === 'resolution') && (it['from'] ?? it['fromString']) && !(it['to'] ?? it['toString']),
          );
          if (cleared && t >= pStart && t <= pEnd) reopenedInPeriod = true;
        }

        // Epic: the parent when it is an epic (hierarchy level 1); a sub-task's parent is not.
        let epicKey: string | undefined;
        const parent = obj(f['parent']);
        const parentType = obj(obj(parent['fields'])['issuetype']);
        const ownType = obj(f['issuetype']);
        if (typeof parent['key'] === 'string' && ownType['subtask'] !== true) {
          const level = parentType['hierarchyLevel'];
          if (level === undefined || level === 1 || parentType['name'] === 'Epic') epicKey = asciiUpper(parent['key']);
        }

        const t: TicketEvidence = {
          key,
          exists: true,
          projectKey: asciiUpper(String(obj(f['project'])['key'] ?? '')),
          reopenedInPeriod,
          footprints: footprints.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)),
          worklogs,
        };
        if (epicKey) t.epicKey = epicKey;
        const resolvedAt = jiraInstant(f['resolutiondate']);
        if (resolvedAt) t.resolvedAt = resolvedAt;
        tickets[key] = t;
      }
    }
    for (const key of keys) {
      if (!tickets[key]) tickets[key] = { key, exists: false, projectKey: '', reopenedInPeriod: false, footprints: [], worklogs: [] };
    }
    return tickets;
  }

  /** Issue count for a JQL by paging ids; null on a JQL error or beyond COUNT_MAX (section 5). */
  async function countJql(jql: string): Promise<number | null> {
    let count = 0;
    let nextPageToken: string | undefined;
    for (;;) {
      const body: Json = { jql, maxResults: 100, fields: ['id'] };
      if (nextPageToken) body['nextPageToken'] = nextPageToken;
      const r = await call('POST', route`/rest/api/3/search/jql`, body);
      if (!ok(r)) return null;
      const b = obj(r.body);
      count += arr(b['issues']).length;
      if (count > COUNT_MAX) return null;
      nextPageToken = str(b['nextPageToken']);
      if (!nextPageToken) return count;
    }
  }

  async function epicChildren(epicKey: string): Promise<string[]> {
    const r = await call('POST', route`/rest/api/3/search/jql`, { jql: `parent = "${epicKey}" ORDER BY key`, maxResults: SIBLINGS_MAX, fields: ['summary'] });
    if (!ok(r)) return [];
    return arr(obj(r.body)['issues'])
      .map((x) => asciiUpper(String(obj(x)['key'] ?? '')))
      .filter((k) => JIRA_KEY_RE.test(k));
  }

  return {
    async collect({ header, sow, people, ticketKeys }) {
      const keys = [...new Set(ticketKeys.map((k) => asciiUpper(k.trim())).filter((k) => JIRA_KEY_RE.test(k)))].sort();
      const tickets = await fetchTickets(keys, header, people);
      const counts: Record<string, number | null> = {};
      for (const m of sow.milestones) counts[m.id] = await countJql(m.jql);
      return { tickets, counts };
    },

    async counterEvidence({ header, people, lines, tickets }) {
      const siblings: Record<string, string[]> = {};
      const byEpic = new Map<string, string[]>();
      for (const line of lines) {
        const key = line.ticketKey ? asciiUpper(line.ticketKey) : undefined;
        const epic = key ? tickets[key]?.epicKey : undefined;
        if (!key || !epic || !JIRA_KEY_RE.test(epic)) continue;
        if (!byEpic.has(epic)) byEpic.set(epic, await epicChildren(epic));
        siblings[key] = (byEpic.get(epic) ?? []).filter((k) => k !== key);
      }
      const missing = [...new Set(Object.values(siblings).flat())].filter((k) => !tickets[k]).sort();
      const extra = missing.length ? await fetchTickets(missing, header, people) : {};
      const input: CounterEvidenceInput = { tickets: { ...tickets, ...extra }, siblings };
      return input;
    },
  };
}
