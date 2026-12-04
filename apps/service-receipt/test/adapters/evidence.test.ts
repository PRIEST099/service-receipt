// jira/evidence.ts against recorded-shape Jira responses (no site): footprints by account and by
// alias, worklogs dated by `created`, reopening in the period, epics, missing tickets, paging, and
// milestone counts that page ids and give null beyond 1,000 or on a JQL error.
import { describe, expect, it } from 'vitest';
import { route } from '@forge/api';
import { createJiraEvidence, jiraInstant, personMatcher } from '../../src/jira/evidence';
import type { JiraCall } from '../../src/jira/client';
import type { InvoiceHeader, Sow } from '../../src/core/types';
import type { PersonRef } from '../../src/ports';

const header: InvoiceHeader = {
  invoiceId: 'inv', vendorId: 'v', invoiceNumber: 'BL-1', periodStart: '2026-11-01', periodEnd: '2026-11-30', submittedAt: '2026-12-01T09:00:00.000Z',
};
const people: PersonRef[] = [
  { personKey: 'tomas', displayName: 'Tomas', alias: 'bl-tomas' },
  { personKey: 'leo', displayName: 'Leo', alias: 'bl-leo' },
  { personKey: 'José'.normalize('NFD'), displayName: 'José', accountId: 'acc-jose' },
];
const sow = (milestones: Sow['milestones'] = []): Sow => ({
  id: 's', capCents: 0 as never, graceDays: 3, scope: { projects: ['CHK'], epics: [] }, rates: {}, roster: [], milestones,
});
const adf = (text: string) => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });

const issue117 = {
  id: '10117',
  key: 'CHK-117',
  fields: {
    project: { key: 'CHK' },
    issuetype: { subtask: false },
    parent: { key: 'CHK-2', fields: { issuetype: { name: 'Epic', hierarchyLevel: 1 } } },
    assignee: { accountId: 'acc-jose' },
    resolutiondate: '2026-11-06T18:00:00.000+0000',
    labels: ['bl-tomas'],
    created: '2026-10-20T08:00:00.000+0000',
    comment: { total: 2, comments: [{ created: '2026-11-03T11:00:00.000+0000', author: { accountId: 'app' }, body: adf('bl-leo: reviewed the 3-D Secure flow') }] },
    worklog: {
      total: 1,
      worklogs: [{ started: '2026-11-02T09:00:00.000+0000', created: '2026-11-02T17:30:00.000+0000', timeSpentSeconds: 28800, author: { accountId: 'app' }, comment: adf('bl-tomas challenge flow') }],
    },
  },
};

function jira(overrides: Partial<Record<string, (body: unknown, path: string) => { status: number; body?: unknown }>> = {}): { call: JiraCall; log: string[] } {
  const log: string[] = [];
  const call: JiraCall = async (method, path, body) => {
    const p = path.value;
    log.push(`${method} ${p}`);
    for (const [prefix, fn] of Object.entries(overrides)) if (p.startsWith(prefix)) return fn!(body, p) as { status: number; body: unknown };
    if (p === '/rest/api/3/issue/bulkfetch') {
      const keys = (body as { issueIdsOrKeys: string[] }).issueIdsOrKeys;
      return { status: 200, body: { issues: keys.includes('CHK-117') ? [issue117] : [], issueErrors: keys.filter((k) => k !== 'CHK-117') } };
    }
    if (p === '/rest/api/3/changelog/bulkfetch') {
      return {
        status: 200,
        body: {
          issueChangeLogs: [
            {
              issueId: '10117',
              changeHistories: [
                { created: '2026-11-01T08:30:00.000+0000', author: { accountId: 'app' }, items: [{ field: 'assignee', to: 'acc-jose' }] },
                { created: '2026-11-06T18:00:00.000+0000', author: { accountId: 'acc-jose' }, items: [{ field: 'status', fieldId: 'status', from: '1', to: '3' }] },
                { created: '2026-11-10T10:00:00.000+0000', author: { accountId: 'app' }, items: [{ field: 'resolution', fieldId: 'resolution', from: '10000', fromString: 'Done', to: null, toString: null }] },
              ],
            },
          ],
        },
      };
    }
    if (p.startsWith('/rest/api/3/issue/CHK-117/comment')) {
      return { status: 200, body: { comments: [{ created: '2026-11-04T09:00:00.000+0000', author: { accountId: 'acc-jose' }, body: adf('done') }] } };
    }
    return { status: 404, body: {} };
  };
  return { call, log };
}

describe('jira evidence adapter', () => {
  it('normalises Jira timestamps to UTC instants', () => {
    expect(jiraInstant('2026-11-17T09:30:00.000+0000')).toBe('2026-11-17T09:30:00.000Z');
    expect(jiraInstant('2026-11-17T10:30:00.000+01:00')).toBe('2026-11-17T09:30:00.000Z');
    expect(jiraInstant('2026-11-17T09:30:00Z')).toBe('2026-11-17T09:30:00.000Z');
    expect(jiraInstant('17/11/2026')).toBeUndefined();
  });

  it('matches aliases as whole words in any case and account ids exactly (NFC person keys)', () => {
    const m = personMatcher(people);
    expect(m.inText('Paired with BL-TOMAS today')).toEqual(['tomas']);
    expect(m.inText('bl-tomasz did it')).toEqual([]);
    expect(m.byAccount('acc-jose')).toBe('José'.normalize('NFC'));
    expect(m.byLabel('BL-Leo')).toBe('leo');
  });

  it('builds TicketEvidence: footprints, worklogs, epic, resolution, reopening, and missing tickets', async () => {
    const { call, log } = jira();
    const ev = createJiraEvidence(call);
    const { tickets } = await ev.collect({ header, sow: sow(), people, ticketKeys: ['chk-117', 'CHK-999', 'not a key'] });
    expect(Object.keys(tickets).sort()).toEqual(['CHK-117', 'CHK-999']);
    expect(tickets['CHK-999']).toEqual({ key: 'CHK-999', exists: false, projectKey: '', reopenedInPeriod: false, footprints: [], worklogs: [] });
    const t = tickets['CHK-117']!;
    const jose = 'José'.normalize('NFC');
    expect(t).toMatchObject({ exists: true, projectKey: 'CHK', epicKey: 'CHK-2', resolvedAt: '2026-11-06T18:00:00.000Z', reopenedInPeriod: true });
    expect(t.worklogs).toEqual([{ personKey: 'tomas', minutes: 480, started: '2026-11-02T09:00:00.000Z', created: '2026-11-02T17:30:00.000Z', matchedBy: 'name' }]);
    expect(t.footprints).toEqual([
      { personKey: 'tomas', kind: 'assignee', at: '2026-10-20T08:00:00.000Z', matchedBy: 'name' },
      { personKey: jose, kind: 'assignee', at: '2026-11-01T08:30:00.000Z', matchedBy: 'account' },
      { personKey: 'tomas', kind: 'worklog', at: '2026-11-02T17:30:00.000Z', matchedBy: 'name' },
      { personKey: 'leo', kind: 'comment', at: '2026-11-03T11:00:00.000Z', matchedBy: 'name' },
      { personKey: jose, kind: 'comment', at: '2026-11-04T09:00:00.000Z', matchedBy: 'account' },
      { personKey: jose, kind: 'transition', at: '2026-11-06T18:00:00.000Z', matchedBy: 'account' },
    ]);
    // The second comment page was fetched because total (2) exceeded the embedded list (1).
    expect(log.some((l) => l.startsWith('GET /rest/api/3/issue/CHK-117/comment?startAt=1'))).toBe(true);
  });

  it('does not count a reopening outside the period, and fails the match on a bulkfetch error', async () => {
    const outside = { ...header, periodStart: '2026-11-11', periodEnd: '2026-11-30' };
    const { tickets } = await createJiraEvidence(jira().call).collect({ header: outside, sow: sow(), people, ticketKeys: ['CHK-117'] });
    expect(tickets['CHK-117']!.reopenedInPeriod).toBe(false);
    const broken = jira({ '/rest/api/3/issue/bulkfetch': () => ({ status: 503 }) });
    await expect(createJiraEvidence(broken.call).collect({ header, sow: sow(), people, ticketKeys: ['CHK-117'] })).rejects.toThrow(/503/);
  });

  it('counts a milestone JQL by paging ids; null beyond 1,000 and on a JQL error', async () => {
    const pages = (total: number) => (body: unknown) => {
      const token = Number((body as { nextPageToken?: string }).nextPageToken ?? 0);
      const n = Math.min(100, total - token);
      const next = token + n < total ? String(token + n) : undefined;
      return { status: 200, body: { issues: Array.from({ length: n }, (_, i) => ({ id: String(token + i) })), ...(next ? { nextPageToken: next } : {}) } };
    };
    const ms = (id: string) => ({ id, feeCents: 0 as never, jql: 'project = CHK', comparator: '<=' as const, threshold: 5 });
    const count = async (fn: (b: unknown) => { status: number; body?: unknown }) =>
      (await createJiraEvidence(jira({ '/rest/api/3/search/jql': fn }).call).collect({ header, sow: sow([ms('M')]), people, ticketKeys: [] })).counts['M'];
    expect(await count(pages(8))).toBe(8);
    expect(await count(pages(250))).toBe(250);
    expect(await count(pages(1000))).toBe(1000);
    expect(await count(pages(1001))).toBeNull();
    expect(await count(() => ({ status: 400, body: { errorMessages: ['bad JQL'] } }))).toBeNull();
  });

  it('gathers same-epic siblings for flagged lines and fetches their evidence', async () => {
    const { call, log } = jira({
      '/rest/api/3/search/jql': (body) => {
        expect((body as { jql: string }).jql).toBe('parent = "CHK-2" ORDER BY key');
        return { status: 200, body: { issues: [{ key: 'CHK-117' }, { key: 'CHK-118' }] } };
      },
    });
    const ev = createJiraEvidence(call);
    const { tickets } = await ev.collect({ header, sow: sow(), people, ticketKeys: ['CHK-117'] });
    const line = { id: 'l', lineNo: 1, kind: 'TM' as const, personKey: 'tomas', ticketKey: 'CHK-117', invoicedCents: 0 as never, description: 'x' };
    const ce = await ev.counterEvidence({ header, people, lines: [line], tickets });
    expect(ce.siblings).toEqual({ 'CHK-117': ['CHK-118'] });
    expect(ce.tickets['CHK-118']).toMatchObject({ exists: false });
    expect(log.filter((l) => l === 'POST /rest/api/3/issue/bulkfetch')).toHaveLength(2);
  });

  it('builds every path with route`` (the stub escapes parameters like the real one)', () => {
    expect(route`/rest/api/3/issue/${'A B'}/comment`.value).toBe('/rest/api/3/issue/A%20B/comment');
  });
});
