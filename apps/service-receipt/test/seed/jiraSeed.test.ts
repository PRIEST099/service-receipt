// "Set up demo" against a fake Jira: projects, issues with alias labels and epic parents, backdated
// worklogs, the Fair-Pay comment, the gate workflow (statuses, global transitions, validator) and app data
// built with the site's real keys. Resumable and idempotent.
import { beforeEach, describe, expect, it } from 'vitest';
import { demoFixture, demoLogicalKeys } from '../../src/core/fixtures/demo';
import { matchInvoice } from '../../src/core/match';
import type { JiraCall, JiraResponse } from '../../src/jira/client';
import { jiraStarted, newSeedState, runSeed, SERVICE_TEMPLATES, siteFixture, type SeedDeps, type SeedState } from '../../src/seed/jiraSeed';
import { memoryPorts } from '../fakes/memoryPorts';

type Json = Record<string, unknown>;

class FakeJira {
  projects = new Map<string, { id: string; key: string; type: string }>();
  issues = new Map<string, { key: string; fields: Json }>();
  worklogs: { key: string; body: Json }[] = [];
  comments: { key: string; body: Json }[] = [];
  siteStatuses: Json[] = [{ id: '10001', statusReference: '10001', name: 'In Review', statusCategory: 'IN_PROGRESS' }, { id: '1', statusReference: '1', name: 'Open', statusCategory: 'TODO' }];
  wf: Json = { id: 'wf-1', version: { versionNumber: 1, id: 'v1' }, statuses: [{ statusReference: '1', layout: { x: 0, y: 0 }, properties: {} }], transitions: [{ id: '1', type: 'INITIAL', toStatusReference: '1', links: [], name: 'Create', validators: [] }] };
  updates = 0;
  takenKeys = new Set(['CHK']);
  /** Templates this fake site does not offer (newer sites dropped the classic service template). */
  missingTemplates = new Set<string>();
  templatesTried: string[] = [];
  failWorklogAt: number | null = null;
  nextId = 10000;
  counters = new Map<string, number>();

  call: JiraCall = async (method, path, body): Promise<JiraResponse> => {
    const p = (path as unknown as { value: string }).value;
    const b = (body ?? {}) as Json;
    if (method === 'POST' && p === '/rest/api/3/project') {
      const key = String(b['key']);
      this.templatesTried.push(String(b['projectTemplateKey']));
      if (this.missingTemplates.has(String(b['projectTemplateKey']))) return { status: 400, body: { errorMessages: ['The project template specified does not exist.'] } };
      if (this.takenKeys.has(key)) return { status: 400, body: { errors: { projectKey: 'taken' } } };
      this.takenKeys.add(key);
      const proj = { id: String(++this.nextId), key, type: String(b['projectTypeKey']) };
      this.projects.set(key, proj);
      return { status: 201, body: { id: Number(proj.id), key } };
    }
    let m = /^\/rest\/api\/3\/project\/([A-Z0-9]+)$/.exec(p);
    if (method === 'GET' && m) {
      const proj = this.projects.get(m[1]!);
      if (!proj) return { status: 404, body: {} };
      return { status: 200, body: { id: proj.id, key: proj.key, issueTypes: [{ id: '10000', name: 'Epic' }, { id: '10002', name: 'Task' }, { id: '10005', name: 'Bug' }] } };
    }
    if (method === 'GET' && p.startsWith('/rest/servicedeskapi/servicedesk?')) {
      return { status: 200, body: { values: [...this.projects.values()].filter((x) => x.type === 'service_desk').map((x) => ({ id: `sd-${x.key}`, projectKey: x.key })) } };
    }
    if (method === 'GET' && /\/requesttype/.test(p)) return { status: 200, body: { values: [{ id: '42', name: 'Get IT help', issueTypeId: '10007' }] } };
    if (method === 'POST' && p === '/rest/api/3/issue/bulk') {
      const issues = (b['issueUpdates'] as { fields: Json }[]).map((u) => {
        const projKey = String((u.fields['project'] as Json)['key']);
        const n = (this.counters.get(projKey) ?? 0) + 1;
        this.counters.set(projKey, n);
        const key = `${projKey}-${n}`;
        this.issues.set(key, { key, fields: u.fields });
        return { key, id: String(++this.nextId) };
      });
      return { status: 201, body: { issues, errors: [] } };
    }
    m = /^\/rest\/api\/3\/issue\/([A-Z0-9]+-\d+)\/worklog/.exec(p);
    if (method === 'POST' && m) {
      if (this.failWorklogAt !== null && this.worklogs.length === this.failWorklogAt) {
        this.failWorklogAt = null;
        throw new Error('function timed out');
      }
      this.worklogs.push({ key: m[1]!, body: b });
      return { status: 201, body: { id: String(this.worklogs.length) } };
    }
    m = /^\/rest\/api\/3\/issue\/([A-Z0-9]+-\d+)\/comment/.exec(p);
    if (method === 'POST' && m) {
      this.comments.push({ key: m[1]!, body: b });
      return { status: 201, body: {} };
    }
    if (method === 'GET' && p.startsWith('/rest/api/3/workflows/capabilities')) {
      return { status: 200, body: { forgeRules: [{ id: 'ari:cloud:ecosystem::extension/app/env/static/sr-gate', ruleKey: 'forge:expression-validator' }] } };
    }
    if (method === 'POST' && p.startsWith('/rest/api/3/workflows?')) return { status: 200, body: { statuses: this.siteStatuses, workflows: [this.wf] } };
    if (method === 'GET' && p.startsWith('/rest/api/3/statuses/search')) {
      const q = decodeURIComponent(/searchString=([^&]*)/.exec(p)![1]!).toLowerCase();
      return { status: 200, body: { values: this.siteStatuses.filter((s) => String(s['name']).toLowerCase().includes(q)) } };
    }
    if (method === 'POST' && p === '/rest/api/3/workflows/update/validation') return { status: 200, body: { errors: [] } };
    if (method === 'POST' && p === '/rest/api/3/workflows/update') {
      this.updates += 1;
      const payload = b as { statuses: Json[]; workflows: Json[] };
      for (const s of payload.statuses) {
        if (!this.siteStatuses.some((x) => x['statusReference'] === s['statusReference'] || x['id'] === s['id'])) {
          const id = String(20000 + this.siteStatuses.length);
          // Jira assigns an id; later reads use it as the reference too.
          const oldRef = s['statusReference'];
          this.siteStatuses.push({ ...s, id, statusReference: id });
          const wf = payload.workflows[0]!;
          wf['statuses'] = (wf['statuses'] as Json[]).map((x) => (x['statusReference'] === oldRef ? { ...x, statusReference: id } : x));
          wf['transitions'] = (wf['transitions'] as Json[]).map((x) => (x['toStatusReference'] === oldRef ? { ...x, toStatusReference: id } : x));
        }
      }
      this.wf = { ...payload.workflows[0]!, version: { versionNumber: this.updates + 1, id: `v${this.updates + 1}` } };
      return { status: 200, body: {} };
    }
    return { status: 404, body: { errorMessages: [`fake jira: no route ${method} ${p}`] } };
  };
}

const ANCHOR = '2026-12-03';

function deps(jira: FakeJira, ports: ReturnType<typeof memoryPorts>, store: { s: SeedState | null }, appData: string[]): SeedDeps {
  return {
    call: jira.call,
    repo: ports.repo,
    now: () => '2026-12-03T10:00:00.000Z',
    load: async () => (store.s ? structuredClone(store.s) : null),
    save: async (s) => {
      store.s = structuredClone(s);
    },
    onAppData: async (anchor, vendorId) => {
      appData.push(`${anchor}:${vendorId}`);
    },
  };
}

describe('Set up demo (seed runner)', () => {
  let jira: FakeJira;
  let ports: ReturnType<typeof memoryPorts>;
  let store: { s: SeedState | null };
  let appData: string[];
  const logicalFx = demoFixture(ANCHOR);

  beforeEach(() => {
    jira = new FakeJira();
    ports = memoryPorts(logicalFx);
    store = { s: newSeedState('run-1', 'acc-admin', ANCHOR, '2026-12-03T10:00:00.000Z') };
    appData = [];
  });

  it('creates both projects, every issue, worklog and comment, the gate workflow and the app data', async () => {
    expect(await runSeed(deps(jira, ports, store, appData), 60_000)).toBe('done');
    const s = store.s!;
    expect(Object.values(s.steps).every((x) => x === 'done')).toBe(true);
    expect(s.invoiceProject).toMatchObject({ key: 'SRVI', serviceDeskId: 'sd-SRVI', requestTypeId: '42', issueTypeId: '10007' });
    expect(s.checkoutProject?.key).toBe('CHKD'); // CHK was taken
    const logical = demoLogicalKeys();
    expect(Object.keys(s.keys)).toHaveLength(logical.epics.length + logical.tickets.length + logical.octoberTickets.length + logical.sev1Bugs.length);

    // Labels mark holders; tickets hang under the real epic keys; bugs carry sev-1.
    const line9Ticket = jira.issues.get(s.keys['CHK-109']!)!;
    expect(line9Ticket.fields['labels']).toEqual(['bl-jonas']);
    expect(line9Ticket.fields['parent']).toEqual({ key: s.keys['CHK-1'] });
    expect(jira.issues.get(s.keys['CHK-150']!)!.fields['labels']).toEqual(['sev-1']);

    // Worklogs: every fixture worklog, started backdated, comment naming the alias.
    const fx = siteFixture(s)!;
    const expected = Object.values(fx.tickets).reduce((n, t) => n + t.worklogs.length, 0);
    expect(jira.worklogs).toHaveLength(expected);
    const first = jira.worklogs[0]!;
    expect(String(first.body['started'])).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.000\+0000$/);
    expect(JSON.stringify(first.body['comment'])).toMatch(/bl-[a-z]+:/);
    // The Fair-Pay comment: line 9's person (bl-leo) on line 11's ticket.
    expect(jira.comments.map((c) => [c.key, JSON.stringify(c.body).includes('bl-leo')])).toContainEqual([s.keys['CHK-111'], true]);

    // Gate: In review reused, two new statuses, three global transitions, validator on two.
    expect(s.gate?.statuses.inReview.statusId).toBe('10001');
    const transitions = (jira.wf['transitions'] as Json[]).filter((t) => t['type'] === 'GLOBAL');
    expect(transitions).toHaveLength(3);
    expect(transitions.filter((t) => (t['validators'] as Json[]).length === 1)).toHaveLength(2);

    // App data uses the real keys, so the November CSV matches as on the golden path.
    expect(appData).toEqual([`${ANCHOR}:${fx.vendorId}`]);
    const sow = await ports.repo.getSow(fx.sow.id);
    expect(sow?.sow.scope.projects).toEqual(['CHKD']);
    expect(sow?.sow.milestones[0]?.jql).toContain('project = CHKD');
    const ledger = await ports.repo.ledgerForVendor(fx.vendorId);
    expect(ledger.every((e) => !e.ticketKey || e.ticketKey.startsWith('CHKD-'))).toBe(true);
    const results = matchInvoice(fx.november.lines, { invoice: fx.november.header, sow: fx.sow, ledger, tickets: fx.tickets, counts: fx.countsBefore, enabled: fx.enabled });
    const byId = new Map(fx.november.lines.map((l) => [l.id, l.lineNo]));
    expect(results.filter((r) => r.status !== 'SUPPORTED').map((r) => byId.get(r.lineId)).sort((a, b) => a! - b!)).toEqual([9, 17, 30, 34]);
  });

  it('resumes after an interruption without creating anything twice', async () => {
    jira.failWorklogAt = 20;
    expect(await runSeed(deps(jira, ports, store, appData), 60_000)).toBe('failed');
    expect(store.s!.error?.step).toBe('worklogs');
    const issuesBefore = jira.issues.size;
    expect(await runSeed(deps(jira, ports, store, appData), 60_000)).toBe('done');
    expect(jira.issues.size).toBe(issuesBefore);
    const fx = siteFixture(store.s!)!;
    expect(jira.worklogs).toHaveLength(Object.values(fx.tickets).reduce((n, t) => n + t.worklogs.length, 0));
  });

  it('a second run on a finished seed changes nothing in Jira', async () => {
    await runSeed(deps(jira, ports, store, appData), 60_000);
    const counts = [jira.issues.size, jira.worklogs.length, jira.comments.length, jira.updates];
    for (const k of Object.keys(store.s!.steps)) (store.s!.steps as Record<string, string>)[k] = k === 'workflow' ? 'pending' : 'done';
    expect(await runSeed(deps(jira, ports, store, appData), 60_000)).toBe('done');
    expect([jira.issues.size, jira.worklogs.length, jira.comments.length, jira.updates]).toEqual(counts);
  });

  it('on a newer site without the classic service template, falls back to the next template the site offers', async () => {
    jira.missingTemplates.add('com.atlassian.servicedesk:simplified-it-service-management');
    expect(await runSeed(deps(jira, ports, store, appData), 60_000)).toBe('done');
    expect(store.s!.invoiceProject?.key).toBe('SRVI'); // same key, next template
    expect(jira.templatesTried.slice(0, 2)).toEqual([
      'com.atlassian.servicedesk:simplified-it-service-management',
      'com.atlassian.servicedesk:simplified-it-service-management-operations',
    ]);
  });

  it('names the real cause when no service template exists (no Jira Service Management)', async () => {
    for (const t of SERVICE_TEMPLATES) jira.missingTemplates.add(t);
    expect(await runSeed(deps(jira, ports, store, appData), 60_000)).toBe('failed');
    expect(store.s!.error).toMatchObject({ step: 'invoice-project' });
    expect(store.s!.error?.message).toMatch(/offers none of the project templates it needs\. Is Jira Service Management installed\?/);
    expect(jira.projects.size).toBe(0);
  });

  it('formats started times the way Jira expects', () => {
    expect(jiraStarted('2026-11-10T09:00:00.000Z')).toBe('2026-11-10T09:00:00.000+0000');
  });
});
