// Issue panel resolver: authorisation from context only, the "preparing" state, preview/submit,
// the admin-only demo loader; and the deployed wiring (index.resPanel, index.matchWorker) end to
// end over the @forge/* stubs with the SQL fake as the database.
import { beforeEach, describe, expect, it } from 'vitest';
import { DEMO_TEST_ANCHOR, demoFixture } from '../../src/core/fixtures/demo';
import { handleMatchEvent } from '../../src/consumers/matchWorker';
import { createPanelHandlers, type PanelContext } from '../../src/resolvers/panel';
import type { JiraCall } from '../../src/jira/client';
import type { SeedState } from '../../src/seed/jiraSeed';
import type { Setup } from '../../src/platform/settings';
import { demoInvoiceCsv } from '../../src/seed/appData';
import { memoryPorts, type MemoryPorts } from '../fakes/memoryPorts';
import { SqlFake } from '../fakes/sqlFake';
import { __setJiraHandler, calls } from '../stubs/forge-api';
import { store } from '../stubs/forge-kvs';
import { __setSqlEngine, runner } from '../stubs/forge-sql';
import { InvocationError, pushed } from '../stubs/forge-events';
import * as index from '../../src/index';

const fx = demoFixture(DEMO_TEST_ANCHOR);
const ctx = (over: Partial<PanelContext> = {}): PanelContext => ({ accountId: 'acc-admin', accountType: 'licensed', extension: { issue: { key: 'VI-7' } }, ...over });

function userJira(opts: { canSee?: boolean; admin?: boolean; reporter?: string } = {}): JiraCall {
  return async (_m, path) => {
    if (path.value.startsWith('/rest/api/3/issue/')) return opts.canSee === false ? { status: 404, body: {} } : { status: 200, body: { fields: { reporter: { accountId: opts.reporter ?? 'acc-vendor' } } } };
    if (path.value.startsWith('/rest/api/3/mypermissions')) return { status: 200, body: { permissions: { ADMINISTER: { havePermission: opts.admin ?? true } } } };
    return { status: 404, body: {} };
  };
}

function handlers(ports: MemoryPorts, jira: JiraCall = userJira(), ready = true, extra: { appJira?: JiraCall; seed?: SeedState | null } = {}) {
  let setup: Setup = {};
  return createPanelHandlers({
    ports,
    userJira: jira,
    ensureSchema: async () => ready,
    getSetup: async () => setup,
    saveSetup: async (p) => (setup = { ...setup, ...p }),
    appJira: extra.appJira ?? (async () => ({ status: 404, body: {} })),
    getSeed: async () => extra.seed ?? null,
  });
}

describe('panel resolver handlers', () => {
  it('answers "preparing" while the schema is not ready, before any other read', async () => {
    const ports = memoryPorts(fx);
    expect(await handlers(ports, userJira(), false).getPanel({ context: ctx() })).toEqual({ status: 'preparing' });
  });

  it('refuses anonymous callers, a context without an issue, and callers who cannot see the issue', async () => {
    const ports = memoryPorts(fx);
    const h = handlers(ports);
    expect(await h.getPanel({ context: ctx({ accountType: 'anonymous' }) })).toMatchObject({ status: 'forbidden' });
    expect(await h.getPanel({ context: ctx({ accountId: undefined }) })).toMatchObject({ status: 'forbidden' });
    expect(await h.getPanel({ context: ctx({ extension: {} }) })).toMatchObject({ status: 'forbidden' });
    expect(await handlers(ports, userJira({ canSee: false })).getPanel({ context: ctx() })).toMatchObject({ status: 'forbidden' });
  });

  it('takes the issue from context, never from the payload', async () => {
    const ports = memoryPorts(fx);
    const h = handlers(ports);
    await h.loadDemo({ context: ctx() });
    const csv = demoInvoiceCsv(demoFixture((await h.getPanel({ context: ctx() }) as { demo: { anchor: string } }).demo.anchor));
    await h.submitCsv({ payload: { csv, issueKey: 'OTHER-1' }, context: ctx() });
    expect(await ports.repo.invoiceForIssue('VI-7')).not.toBeNull();
    expect(await ports.repo.invoiceForIssue('OTHER-1')).toBeNull();
  });

  it('offers the demo loader to site admins only, then attributes, previews and submits the demo CSV', async () => {
    const ports = memoryPorts(fx, { now: '2026-12-03T10:00:00.000Z' });
    expect(await handlers(ports, userJira({ admin: false })).loadDemo({ context: ctx() })).toMatchObject({ status: 'forbidden' });
    const h = handlers(ports);
    const empty = await h.getPanel({ context: ctx() });
    expect(empty).toMatchObject({ status: 'ok', invoice: null, reporterVendor: null, demo: { mode: true, loaded: false, canLoad: true } });
    expect(await h.previewCsv({ payload: { csv: 'x' }, context: ctx() })).toMatchObject({ status: 'invalid' });
    const loaded = await h.loadDemo({ context: ctx() });
    expect(loaded).toMatchObject({ status: 'ok', anchor: '2026-12-03', octoberCreated: true });
    const { csv } = (await h.demoCsv({ context: ctx() })) as { csv: string };
    const preview = await h.previewCsv({ payload: { csv }, context: ctx() });
    expect(preview).toMatchObject({ status: 'ok', lineCount: 34, invoiced: { text: '$86,400.00' }, skipped: [] });
    const submitted = await h.submitCsv({ payload: { csv }, context: ctx() });
    expect(submitted).toMatchObject({ status: 'ok', result: { ok: true, state: 'RECEIVED', lineCount: 34, queued: true } });
    const panel = await h.getPanel({ context: ctx() });
    expect(panel).toMatchObject({ status: 'ok', invoice: { state: 'RECEIVED', linesTotal: 34 }, reporterVendor: { id: fx.vendorId } });
    // A second loadDemo adopts the October invoice instead of rewriting it.
    expect(await h.loadDemo({ context: ctx() })).toMatchObject({ status: 'ok', octoberCreated: false });
  });

  it('refuses a non-string or oversized payload', async () => {
    const h = handlers(memoryPorts(fx));
    expect(await h.submitCsv({ payload: { csv: 42 }, context: ctx() })).toMatchObject({ status: 'invalid' });
    expect(await h.submitCsv({ payload: { csv: 'x'.repeat(262_145) }, context: ctx() })).toMatchObject({ status: 'invalid' });
  });

  it('turns an unexpected error into a message with a reference, never a throw', async () => {
    const ports = memoryPorts(fx);
    const h = handlers(ports, async () => {
      throw new Error('socket hang up');
    });
    expect(await h.getPanel({ context: ctx() })).toMatchObject({ status: 'error', message: expect.stringMatching(/reference/) });
  });

  it('retryMatch re-queues only a failed or never-started match', async () => {
    const ports = memoryPorts(fx);
    const h = handlers(ports);
    expect(await h.retryMatch({ context: ctx() })).toEqual({ status: 'ok', queued: false });
  });
});

describe('match-q consumer handler', () => {
  it('ignores a malformed body, retries while the schema is not ready or the invoice is locked', async () => {
    const ports = memoryPorts(fx);
    expect(await handleMatchEvent(ports, { body: { invoiceId: 'x; DROP' } }, async () => true)).toBe('INVALID');
    expect(await handleMatchEvent(ports, { body: { invoiceId: fx.november.header.invoiceId } }, async () => false)).toBeInstanceOf(InvocationError);
    await ports.lock.acquire(`lock:invoice:${fx.november.header.invoiceId}`, 60_000, 'other');
    expect(await handleMatchEvent(ports, { body: { invoiceId: fx.november.header.invoiceId } }, async () => true)).toBeInstanceOf(InvocationError);
    ports.locks.clear();
    expect(await handleMatchEvent(ports, { body: { invoiceId: fx.november.header.invoiceId } }, async () => true)).toBe('NOOP');
  });
});

describe('deployed wiring over the @forge/* stubs (index.resPanel, index.matchWorker)', () => {
  let sql: SqlFake;
  beforeEach(() => {
    sql = new SqlFake();
    __setSqlEngine(sql.engine());
    store.clear();
    runner.applied.clear();
    pushed.length = 0;
  });

  const invoke = (functionKey: string, payload?: unknown) =>
    (index.resPanel as unknown as (p: unknown) => Promise<Record<string, unknown>>)({ call: { functionKey, payload }, context: ctx() });

  it('migrates lazily, loads the demo, ingests the CSV and matches it against what Jira holds', async () => {
    // A site with no seeded tickets yet (M3 seeds them): bulkfetch finds none of the keys.
    __setJiraHandler((as, method, path, body) => {
      if (as === 'user' && path.startsWith('/rest/api/3/issue/VI-7')) return { status: 200, body: { fields: { reporter: { accountId: 'acc-admin' } } } };
      if (as === 'user' && path.startsWith('/rest/api/3/mypermissions')) return { status: 200, body: { permissions: { ADMINISTER: { havePermission: true } } } };
      if (as === 'app' && path === '/rest/api/3/issue/bulkfetch') return { status: 200, body: { issues: [], issueErrors: (body as { issueIdsOrKeys: string[] }).issueIdsOrKeys } };
      if (as === 'app' && path === '/rest/api/3/search/jql') return { status: 200, body: { issues: Array.from({ length: 8 }, (_, i) => ({ id: String(i) })) } };
      return { status: 404, body: {} };
    });
    expect(await invoke('getPanel')).toMatchObject({ status: 'ok', invoice: null }); // ran the 18 migrations inline
    expect(runner.applied.size).toBe(18);
    expect(await invoke('loadDemo')).toMatchObject({ status: 'ok' });
    const { csv } = (await invoke('demoCsv')) as { csv: string };
    expect(await invoke('submitCsv', { csv })).toMatchObject({ status: 'ok', result: { ok: true, lineCount: 34 } });
    const job = pushed.find((p) => p.queue === 'match-q')!;
    expect(job.event).toEqual({ body: { invoiceId: expect.stringMatching(/^[0-9a-f]{20}$/) } });
    await index.matchWorker(job.event as { body: Record<string, unknown> });
    const panel = (await invoke('getPanel')) as { invoice: { state: string; counts: Record<string, number>; lines: { lineNo: number; findings: { rule: string }[] }[] } };
    expect(panel.invoice.state).toBe('IN_REVIEW');
    // Every T&M ticket is unknown to this site, so 33 lines are OUT_OF_SCOPE; the milestone fails 8 > 5.
    expect(panel.invoice.counts).toMatchObject({ FLAGGED: 34 });
    expect(panel.invoice.lines.find((l) => l.lineNo === 34)!.findings.map((f) => f.rule)).toEqual(['ACCEPTANCE_NOT_MET']);
    expect(panel.invoice.lines.find((l) => l.lineNo === 1)!.findings.map((f) => f.rule)).toContain('OUT_OF_SCOPE');
    // Resolver reads ran as the user, evidence reads as the app.
    expect(calls.filter((c) => c.path === '/rest/api/3/issue/bulkfetch').every((c) => c.as === 'app')).toBe(true);
  });
});
