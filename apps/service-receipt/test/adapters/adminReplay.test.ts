// "Replay the demo from the start": reopens the closed sev-1 bugs, resets the demo vendor's invoices to the seeded
// state (the October contest is open again) and forgets the demo request, so the judge path can run again.
import { describe, expect, it } from 'vitest';
import { DEMO_TEST_ANCHOR } from '../../src/core/fixtures/demo';
import type { JiraCall } from '../../src/jira/client';
import { createAdminHandlers, reopenSev1Bugs } from '../../src/resolvers/admin';
import type { Setup } from '../../src/platform/settings';
import { demoInvoiceCsv, seedDemoAppData } from '../../src/seed/appData';
import { newSeedState, SEED_STEPS, siteFixture, type SeedState } from '../../src/seed/jiraSeed';
import { applyLineAction } from '../../src/usecases/lineActions';
import { ingestInvoice } from '../../src/usecases/ingestInvoice';
import { memoryPorts } from '../fakes/memoryPorts';

function seeded(): SeedState {
  const s = newSeedState('run-1', 'acc-admin', DEMO_TEST_ANCHOR, '2026-11-30T08:00:00.000Z');
  for (const k of SEED_STEPS) s.steps[k] = 'done';
  s.checkoutProject = { id: '10010', key: 'CHK', types: { Epic: '1', Task: '2', Bug: '3' } };
  s.invoiceProject = { id: '10011', key: 'SRVI', serviceDeskId: '1', requestTypeId: '2', issueTypeId: '3' };
  return s;
}

/** A tiny Jira: three closed sev-1 bugs that each have a "To Do" transition. */
function fakeJira(admin = true) {
  const status: Record<string, 'done' | 'new'> = { 'CHK-48': 'done', 'CHK-49': 'done', 'CHK-50': 'done' };
  const call: JiraCall = async (method, path, body) => {
    const p = path.value;
    if (p.startsWith('/rest/api/3/mypermissions')) return { status: 200, body: { permissions: { ADMINISTER: { havePermission: admin } } } };
    if (method === 'POST' && p === '/rest/api/3/search/jql') {
      expect((body as { jql: string }).jql).toContain('statusCategory = Done');
      return { status: 200, body: { issues: Object.keys(status).filter((k) => status[k] === 'done').map((key) => ({ key })) } };
    }
    const m = /\/issue\/([^/]+)\/transitions/.exec(p);
    if (m && method === 'GET') return { status: 200, body: { transitions: [{ id: '11', to: { statusCategory: { key: 'new' } } }, { id: '31', to: { statusCategory: { key: 'done' } } }] } };
    if (m && method === 'POST') {
      expect((body as { transition: { id: string } }).transition.id).toBe('11');
      status[m[1]!] = 'new';
      return { status: 204, body: null };
    }
    return { status: 404, body: {} };
  };
  return { call, status };
}

describe('replay the demo', () => {
  it('reopenSev1Bugs moves every closed sev-1 bug back to To Do', async () => {
    const j = fakeJira();
    expect(await reopenSev1Bugs(j.call, 'CHK')).toEqual(['CHK-48', 'CHK-49', 'CHK-50']);
    expect(Object.values(j.status)).toEqual(['new', 'new', 'new']);
  });

  it('resets the invoices to the seeded state and forgets the demo request', async () => {
    const seed = seeded();
    const fx = siteFixture(seed)!;
    const ports = memoryPorts(fx);
    await seedDemoAppData(ports.repo, fx, ['acc-admin'], '2026-11-30T08:00:00.000Z');
    await ingestInvoice(ports, { issueKey: 'SRVI-1', reporterAccountId: 'acc-admin', csv: demoInvoiceCsv(fx), source: 'demo', actor: { accountId: 'v', type: 'simulated' } });
    // The judge path answered the October contest; replay must reopen it.
    const oct = fx.october.header.invoiceId;
    const line12 = (await ports.repo.getInvoice(oct))!.lines.find((l) => l.contest?.state === 'OPEN')!;
    await applyLineAction(ports, oct, line12.id, { type: 'UPHOLD' }, { accountId: 'acc-admin', type: 'user' });
    expect((await ports.repo.getInvoice(oct))!.lines.find((l) => l.id === line12.id)!.contest?.state).toBe('UPHELD');

    let setup: Setup = { demoRequestKey: 'SRVI-1' };
    const j = fakeJira();
    const h = createAdminHandlers({
      ports,
      userJira: j.call,
      ensureSchema: async () => true,
      getSeed: async () => seed,
      saveSeed: async () => {},
      getSetup: async () => setup,
      saveSetup: async (p) => (setup = { ...setup, ...p }),
    });
    const r = await h.replayDemo({ context: { accountId: 'acc-admin', accountType: 'licensed' } });
    expect(r).toMatchObject({ status: 'ok', reopened: ['CHK-48', 'CHK-49', 'CHK-50'] });
    expect(setup.demoRequestKey).toBe('');
    expect(await ports.repo.invoiceForIssue('SRVI-1')).toBeNull();
    const again = (await ports.repo.getInvoice(oct))!.lines.find((l) => l.contest);
    expect(again?.contest?.state).toBe('OPEN');
  });

  it('is for Jira administrators only, and needs the demo set up', async () => {
    const fx = siteFixture(seeded())!;
    const ports = memoryPorts(fx);
    const base = { ports, ensureSchema: async () => true, saveSeed: async () => {}, getSetup: async () => ({}), saveSetup: async (p: Setup) => p };
    const ctx = { context: { accountId: 'acc', accountType: 'licensed' } };
    expect(await createAdminHandlers({ ...base, userJira: fakeJira(false).call, getSeed: async () => seeded() }).replayDemo(ctx)).toMatchObject({ status: 'forbidden' });
    expect(await createAdminHandlers({ ...base, userJira: fakeJira().call, getSeed: async () => null }).replayDemo(ctx)).toMatchObject({ status: 'invalid' });
  });
});
