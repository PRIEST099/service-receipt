// OWN-1: "Try it on your own project". Reads a project's worklogs as the app (paged, capped), builds the roster
// from worklog authors by account, drafts the invoice (one line per person per ticket), stores it under its own
// vendor with demo = 0, and the real match then runs the rules against (fake) real Jira evidence through the real
// adapter. It creates no Jira issue and never touches the demo vendor.
import { describe, expect, it } from 'vitest';
import { DEMO_TEST_ANCHOR, demoFixture } from '../../src/core/fixtures/demo';
import type { JiraCall } from '../../src/jira/client';
import { createJiraEvidence } from '../../src/jira/evidence';
import { createAdminHandlers } from '../../src/resolvers/admin';
import { seedDemoAppData } from '../../src/seed/appData';
import {
  clearOwnDataCheck,
  OWN_DATA_VENDOR_ID,
  ownDataPeriod,
  ownDataSummary,
  ownPersonKey,
  readProjectWorklogs,
  startOwnDataCheck,
  type OwnDataMeta,
} from '../../src/usecases/ownDataCheck';
import { runMatch } from '../../src/usecases/runMatch';
import { memoryPorts } from '../fakes/memoryPorts';

const fx = demoFixture(DEMO_TEST_ANCHOR);
const NOW = '2026-12-04T12:00:00.000Z'; // period for 30 days: 2026-11-05..2026-12-04
const adf = (text: string) => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const wl = (id: string, accountId: string, displayName: string, started: string, hours: number, created = started) => ({
  id, author: { accountId, displayName }, started, created, timeSpentSeconds: hours * 3600, comment: adf('work'),
});

/** Project OPS on a real site: two real people log their own work; MAX-9 was deleted after the read. */
function site(opts: { browse?: boolean; extraIssues?: number } = {}) {
  const ana = '557058:aaaa-1111';
  const raj = '5b10a2844c20165700ede21g';
  const issues: Record<string, { id: string; key: string; worklogs: ReturnType<typeof wl>[]; embedded?: number; assignee?: string }> = {
    'OPS-1': {
      id: '101', key: 'OPS-1', assignee: ana,
      worklogs: [
        wl('1', ana, 'Ana Real', '2026-11-10T09:00:00.000+0000', 4, '2026-11-10T17:00:00.000+0000'),
        wl('2', ana, 'Ana Real', '2026-11-11T09:00:00.000+0000', 2, '2026-11-11T17:00:00.000+0000'),
        wl('3', raj, 'Raj Real', '2026-11-12T09:00:00.000+0000', 3, '2026-11-12T17:00:00.000+0000'),
        wl('4', raj, 'Raj Real', '2026-10-01T09:00:00.000+0000', 8, '2026-10-01T17:00:00.000+0000'), // before the period
      ],
    },
    'OPS-2': {
      id: '102', key: 'OPS-2', embedded: 1, // the embedded list is incomplete: the worklog endpoint is paged
      worklogs: [wl('5', raj, 'Raj Real', '2026-11-20T09:00:00.000+0000', 1, '2026-11-20T10:00:00.000+0000'), wl('6', raj, 'Raj Real', '2026-11-21T09:00:00.000+0000', 1, '2026-11-21T10:00:00.000+0000')],
    },
    'OPS-3': { id: '103', key: 'OPS-3', worklogs: [wl('7', ana, 'Ana Real', '2026-11-25T09:00:00.000+0000', 2, '2026-11-25T10:00:00.000+0000')] },
  };
  for (let i = 0; i < (opts.extraIssues ?? 0); i++) {
    const key = `OPS-${10 + i}`;
    issues[key] = { id: String(200 + i), key, worklogs: Array.from({ length: 10 }, (_, j) => wl(`x${i}-${j}`, ana, 'Ana Real', '2026-11-15T09:00:00.000+0000', 1)) };
  }
  const deleted = new Set<string>();
  const calls: string[] = [];
  const issueJson = (k: string) => {
    const x = issues[k]!;
    const shown = x.worklogs.slice(0, x.embedded ?? x.worklogs.length);
    return {
      id: x.id, key: x.key,
      fields: {
        project: { key: 'OPS' }, issuetype: { subtask: false }, created: '2026-11-01T08:00:00.000+0000', labels: [],
        ...(x.assignee ? { assignee: { accountId: x.assignee } } : {}),
        comment: { total: 0, comments: [] },
        worklog: { total: x.worklogs.length, worklogs: shown },
      },
    };
  };
  const call: JiraCall = async (method, path, body) => {
    const p = path.value;
    calls.push(`${method} ${p}`);
    if (p.startsWith('/rest/api/3/mypermissions')) return { status: 200, body: { permissions: { ADMINISTER: { havePermission: true }, BROWSE_PROJECTS: { havePermission: opts.browse ?? true } } } };
    if (method === 'POST' && p === '/rest/api/3/search/jql') {
      const b = body as { jql: string; nextPageToken?: string };
      expect(b.jql).toContain('project = "OPS" AND worklogDate >= "2026-11-05" AND worklogDate <= "2026-12-04"');
      const keys = Object.keys(issues);
      const from = Number(b.nextPageToken ?? 0);
      const page = keys.slice(from, from + 2);
      return { status: 200, body: { issues: page.map(issueJson), ...(from + 2 < keys.length ? { nextPageToken: String(from + 2) } : {}) } };
    }
    const m = /^\/rest\/api\/3\/issue\/([A-Z]+-\d+)\/worklog\?startedAfter=(\d+)&startedBefore=(\d+)&startAt=(\d+)/.exec(p);
    if (m) {
      const all = issues[m[1]!]!.worklogs;
      const at = Number(m[4]);
      return { status: 200, body: { total: all.length, worklogs: all.slice(at, at + 1) } };
    }
    if (p === '/rest/api/3/issue/bulkfetch') {
      const keys = (body as { issueIdsOrKeys: string[] }).issueIdsOrKeys.filter((k) => issues[k] && !deleted.has(k));
      return { status: 200, body: { issues: keys.map(issueJson) } };
    }
    if (p === '/rest/api/3/changelog/bulkfetch') return { status: 200, body: { issueChangeLogs: [] } };
    if (/\/rest\/api\/3\/issue\/[A-Z]+-\d+\/worklog\?startAt=/.test(p)) {
      const k = /issue\/([A-Z]+-\d+)\//.exec(p)![1]!;
      const at = Number(/startAt=(\d+)/.exec(p)![1]);
      return { status: 200, body: { total: issues[k]!.worklogs.length, worklogs: issues[k]!.worklogs.slice(at) } };
    }
    return { status: 404, body: {} };
  };
  return { call, calls, deleted, ana, raj };
}

function setup(opts: { browse?: boolean; extraIssues?: number } = {}) {
  const s = site(opts);
  const base = memoryPorts(fx, { now: NOW });
  const ports = { ...base, evidence: createJiraEvidence(s.call) };
  let meta: OwnDataMeta | null = null;
  const deps = { appJira: s.call, userJira: s.call, getMeta: async () => meta, saveMeta: async (m: OwnDataMeta | null) => void (meta = m) };
  return { s, base, ports, deps, meta: () => meta };
}

describe('own-data check (OWN-1)', () => {
  it('period: the last N UTC days ending today', () => {
    expect(ownDataPeriod(NOW, 30)).toEqual({ start: '2026-11-05', end: '2026-12-04' });
    expect(ownDataPeriod(NOW, 1)).toEqual({ start: '2026-12-04', end: '2026-12-04' });
  });

  it('reads worklogs as the app, paged, inside the period only, and stops at the cap', async () => {
    const { s } = setup();
    const r = await readProjectWorklogs(s.call, 'OPS', ownDataPeriod(NOW, 30));
    expect(r.error).toBeNull();
    expect(r.capped).toBeNull();
    expect(r.issuesRead).toBe(3);
    expect(r.worklogs.map((w) => `${w.ticketKey}:${w.displayName}:${w.minutes}`)).toEqual(['OPS-1:Ana Real:240', 'OPS-1:Ana Real:120', 'OPS-1:Raj Real:180', 'OPS-2:Raj Real:60', 'OPS-2:Raj Real:60', 'OPS-3:Ana Real:120']);
    // OPS-2's embedded list was incomplete, so its worklogs were paged from the worklog endpoint.
    expect(s.calls.filter((c) => c.startsWith('GET /rest/api/3/issue/OPS-2/worklog'))).toHaveLength(2);
    const capped = await readProjectWorklogs(setup({ extraIssues: 40 }).s.call, 'OPS', ownDataPeriod(NOW, 30), { max: 300 });
    expect(capped.worklogs).toHaveLength(300);
    expect(capped.capped).toBe('first 300 worklogs');
    let t = 0;
    const timed = await readProjectWorklogs(s.call, 'OPS', ownDataPeriod(NOW, 30), { budgetMs: 1, elapsedMs: () => (t += 1) });
    expect(timed.capped).toBe('time budget reached');
  });

  it('drafts the invoice by account, runs the real rules on real evidence, and every person is matched by account', async () => {
    const { s, base, ports, deps } = setup();
    const started = await startOwnDataCheck(ports, deps, { projectKey: ' ops ', days: '30', rate: '120', actorAccountId: 'acc-admin' });
    expect(started.status).toBe('ok');
    if (started.status !== 'ok') return;
    const meta = started.meta;
    expect(meta).toMatchObject({ projectKey: 'OPS', invoiceNumber: 'OWN-OPS-20261204', worklogsRead: 6, issuesRead: 3, capped: null, linesLeftOut: 0, rateCents: 12_000 });
    expect(meta.people).toEqual([
      { personKey: s.ana, displayName: 'Ana Real', worklogs: 3 },
      { personKey: s.raj, displayName: 'Raj Real', worklogs: 3 },
    ]);
    // One line per person per ticket, demo = 0, no Jira request, its own vendor, and the match is queued.
    const row = (await ports.repo.getInvoiceRow(meta.invoiceId))!;
    expect(row).toMatchObject({ state: 'RECEIVED', issueKey: null, source: 'own-data', demo: false, linesTotal: 4 });
    expect(row.header.vendorId).toBe(OWN_DATA_VENDOR_ID);
    expect(base.pushed).toEqual([{ queue: 'match-q', body: { invoiceId: meta.invoiceId } }]);
    const sow = (await ports.repo.getSow(row.sowId))!;
    expect(sow.demo).toBe(false);
    expect(sow.people.every((p) => p.accountId && !p.alias)).toBe(true);
    expect(sow.sow.scope.projects).toEqual(['OPS']);

    // The real match, through the real Jira evidence adapter.
    expect(await runMatch(ports, meta.invoiceId)).toBe('DONE');
    const sum = (await ownDataSummary(ports, meta))!;
    expect(sum.state).toBe('IN_REVIEW');
    expect(sum.counts.CLEAN).toBe(4);
    expect(sum.invoiced).toBe('$1,560.00'); // 13 h at $120
    expect(sum.cleanSamples.map((c) => c.why)).toEqual([
      // Assignment, worklog footprints and the worklogs themselves, all by the person's own account.
      'Ana Real left 5 footprint(s) on OPS-1 (matched by Atlassian account).',
      'Raj Real left 4 footprint(s) on OPS-1 (matched by Atlassian account).',
      'Raj Real left 4 footprint(s) on OPS-2 (matched by Atlassian account).',
      'Ana Real left 2 footprint(s) on OPS-3 (matched by Atlassian account).',
    ]);
    // Nothing was written to Jira: only reads and searches.
    expect(s.calls.filter((c) => !c.startsWith('GET ') && !c.endsWith('/search/jql') && !c.endsWith('/bulkfetch'))).toEqual([]);
  });

  it('a ticket that disappears before the match is flagged with its reason, shown in the summary', async () => {
    const { s, ports, deps } = setup();
    const started = await startOwnDataCheck(ports, deps, { projectKey: 'OPS', actorAccountId: 'acc-admin' });
    if (started.status !== 'ok') throw new Error(started.message);
    s.deleted.add('OPS-3');
    await runMatch(ports, started.meta.invoiceId);
    const sum = (await ownDataSummary(ports, started.meta))!;
    expect(sum.counts).toMatchObject({ CLEAN: 3, FLAGGED: 1 });
    expect(sum.flagged).toEqual([expect.objectContaining({ person: 'Ana Real', ticketKey: 'OPS-3', amount: '$200.00' })]);
    expect(sum.flagged[0]!.reasons.join(' ')).toContain('OPS-3 does not exist or is not visible');
  });

  it('never touches the demo vendor; "Clear" removes only the own-data rows; a new check replaces the old one', async () => {
    const { ports, deps, meta } = setup();
    await seedDemoAppData(ports.repo, fx, ['acc-admin'], NOW);
    const demoBefore = await ports.repo.listVendorInvoices(fx.vendorId);
    const first = await startOwnDataCheck(ports, deps, { projectKey: 'OPS', actorAccountId: 'acc-admin' });
    const again = await startOwnDataCheck(ports, deps, { projectKey: 'OPS', days: 30, rate: '150.50', actorAccountId: 'acc-admin' });
    expect(first.status).toBe('ok');
    expect(again.status).toBe('ok');
    expect(await ports.repo.listVendorInvoices(OWN_DATA_VENDOR_ID)).toHaveLength(1);
    expect(await clearOwnDataCheck(ports, deps)).toEqual({ invoices: 1 });
    expect(meta()).toBeNull();
    expect(await ports.repo.getVendor(OWN_DATA_VENDOR_ID)).toBeNull();
    expect(await ports.repo.listVendorInvoices(fx.vendorId)).toEqual(demoBefore);
    expect(await ports.repo.getVendor(fx.vendorId)).toMatchObject({ demo: true });
    // The admin's vendor contact is unchanged: the own-data vendor has no contacts.
    expect((await ports.repo.vendorForContact('acc-admin'))?.id).toBe(fx.vendorId);
  });

  it('refuses bad input, projects the admin cannot browse, and empty periods, without changing anything', async () => {
    const { ports, deps } = setup();
    expect(await startOwnDataCheck(ports, deps, { projectKey: 'not a key', actorAccountId: 'a' })).toMatchObject({ status: 'invalid' });
    expect(await startOwnDataCheck(ports, deps, { projectKey: 'OPS', days: '0', actorAccountId: 'a' })).toMatchObject({ status: 'invalid' });
    expect(await startOwnDataCheck(ports, deps, { projectKey: 'OPS', days: '91', actorAccountId: 'a' })).toMatchObject({ status: 'invalid' });
    expect(await startOwnDataCheck(ports, deps, { projectKey: 'OPS', rate: '-5', actorAccountId: 'a' })).toMatchObject({ status: 'invalid' });
    expect(await startOwnDataCheck(ports, deps, { projectKey: 'OPS', rate: '=1+1', actorAccountId: 'a' })).toMatchObject({ status: 'invalid' });
    const blocked = setup({ browse: false });
    expect(await startOwnDataCheck(blocked.ports, blocked.deps, { projectKey: 'OPS', actorAccountId: 'a' })).toMatchObject({ status: 'forbidden' });
    expect(blocked.s.calls.some((c) => c.includes('search/jql'))).toBe(false);
    const empty = setup();
    const emptyPorts = { ...empty.ports, clock: { now: () => '2027-06-01T00:00:00.000Z' } };
    const emptyCall: typeof empty.s.call = async (m, p, b) => (p.value === '/rest/api/3/search/jql' ? { status: 200, body: { issues: [] } } : empty.s.call(m, p, b));
    expect(await startOwnDataCheck(emptyPorts, { ...empty.deps, appJira: emptyCall }, { projectKey: 'OPS', actorAccountId: 'a' })).toMatchObject({ status: 'empty' });
    expect(await ports.repo.getVendor(OWN_DATA_VENDOR_ID)).toBeNull();
  });

  it('person keys: the account id when it fits, else a stable hash', () => {
    expect(ownPersonKey('557058:aaaa-1111')).toBe('557058:aaaa-1111');
    expect(ownPersonKey('x'.repeat(100))).toMatch(/^acct-[0-9a-f]{32}$/);
  });

  it('admin handlers: admin-only, payload carries only key, days and rate', async () => {
    const { s, ports, deps } = setup();
    const notAdmin: typeof s.call = async (m, p, b) => (p.value.includes('permissions=ADMINISTER') ? { status: 200, body: { permissions: { ADMINISTER: { havePermission: false } } } } : s.call(m, p, b));
    const make = (userJira: typeof s.call) =>
      createAdminHandlers({
        ports, userJira, ensureSchema: async () => true, getSeed: async () => null, saveSeed: async () => {}, getSetup: async () => ({}), saveSetup: async (p) => p,
        ownData: { appJira: s.call, getMeta: deps.getMeta, saveMeta: deps.saveMeta },
      });
    const ctx = { context: { accountId: 'acc-admin', accountType: 'licensed' } };
    expect(await make(notAdmin).startOwnData({ payload: { projectKey: 'OPS' }, ...ctx })).toMatchObject({ status: 'forbidden' });
    const h = make(s.call);
    expect(await h.ownDataStatus(ctx)).toEqual({ status: 'ok', enabled: true, summary: null });
    const r = (await h.startOwnData({ payload: { projectKey: 'OPS', days: '30', rate: '100' }, ...ctx })) as { status: string; summary: { meta: { projectKey: string }; linesTotal: number } };
    expect(r).toMatchObject({ status: 'ok', summary: { meta: { projectKey: 'OPS' }, linesTotal: 4 } });
    expect(await h.clearOwnData(ctx)).toEqual({ status: 'ok', cleared: 1 });
    expect(await h.ownDataStatus(ctx)).toEqual({ status: 'ok', enabled: true, summary: null });
  });
});
