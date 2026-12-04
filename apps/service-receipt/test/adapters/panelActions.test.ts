// M3 panel calls: release, line actions, answering an earlier invoice's contest, and the short-pay / close
// steps that go through Jira's own transition (so Jira's refusal is what the user sees) or, without the gate
// statuses, through the panel gate.
import { describe, expect, it } from 'vitest';
import { DEMO_TEST_ANCHOR, demoFixture } from '../../src/core/fixtures/demo';
import type { JiraCall } from '../../src/jira/client';
import { createPanelHandlers, type PanelContext } from '../../src/resolvers/panel';
import { demoInvoiceCsv, seedDemoAppData } from '../../src/seed/appData';
import type { SeedState } from '../../src/seed/jiraSeed';
import { ingestInvoice } from '../../src/usecases/ingestInvoice';
import { runMatch } from '../../src/usecases/runMatch';
import { memoryPorts, type MemoryPorts } from '../fakes/memoryPorts';

const fx = demoFixture(DEMO_TEST_ANCHOR);
const NOV = fx.november.header.invoiceId;
const OCT = fx.october.header.invoiceId;
const ctx = (key = 'SRVI-7'): PanelContext => ({ accountId: 'acc-buyer', accountType: 'licensed', extension: { issue: { key } } });

async function matched(): Promise<MemoryPorts> {
  const ports = memoryPorts(fx);
  await seedDemoAppData(ports.repo, fx, ['acc-vendor'], '2026-11-30T08:00:00.000Z');
  await ingestInvoice(ports, { issueKey: 'SRVI-7', reporterAccountId: 'acc-vendor', csv: demoInvoiceCsv(fx), source: 'demo', actor: { accountId: 'acc-vendor', type: 'simulated' } });
  await runMatch(ports, NOV);
  ports.setNow('2026-12-01T10:00:00.000Z');
  return ports;
}

const seed = { invoiceProject: { key: 'SRVI' }, gate: { statuses: { inReview: { transitionId: '951' }, shortPay: { transitionId: '961' }, closed: { transitionId: '971' } } } } as unknown as SeedState;

function handlers(ports: MemoryPorts, transition: (id: string) => { status: number; body?: unknown } = () => ({ status: 204 }), withSeed = true) {
  const posted: string[] = [];
  const userJira: JiraCall = async (method, path, body) => {
    if (method === 'GET' && path.value.startsWith('/rest/api/3/issue/')) return { status: 200, body: { fields: { reporter: { accountId: 'acc-vendor' } } } };
    if (method === 'POST' && path.value.endsWith('/transitions')) {
      const id = (body as { transition: { id: string } }).transition.id;
      posted.push(id);
      return { status: transition(id).status, body: transition(id).body ?? null };
    }
    return { status: 404, body: {} };
  };
  const h = createPanelHandlers({
    ports,
    userJira,
    ensureSchema: async () => true,
    getSetup: async () => ({}),
    saveSetup: async (p) => p,
    appJira: async () => ({ status: 404, body: {} }),
    getSeed: async () => (withSeed ? seed : null),
  });
  return { h, posted };
}

describe('panel actions', () => {
  it('release pays the undisputed $77,280', async () => {
    const ports = await matched();
    const { h } = handlers(ports);
    const r = (await h.release({ context: ctx() })) as { status: string; result: { ok: boolean; releasedCents: number } };
    expect(r).toMatchObject({ status: 'ok', result: { ok: true, releasedCents: 7_728_000 } });
  });

  it('Approve short-pay shows Jira\'s own refusal word for word, and nothing is credited', async () => {
    const ports = await matched();
    const refusal = 'Service Receipt: you owe Brightline Digital an answer on invoice BL-20261115 line 12 before a short-pay.';
    const { h, posted } = handlers(ports, () => ({ status: 400, body: { errorMessages: [refusal], errors: {} } }));
    const r = await h.moveTo({ payload: { role: 'shortPay' }, context: ctx() });
    expect(posted).toEqual(['961']);
    expect(r).toMatchObject({ status: 'ok', via: 'jira', result: { ok: false, code: 'JIRA_REFUSED', message: refusal } });
    const inv = await ports.repo.getInvoice(NOV);
    expect(inv!.lines.every((l) => l.creditedCents === 0)).toBe(true);
  });

  it('after the buyer answers the earlier contest, the transition goes through and the short-pay is applied', async () => {
    const ports = await matched();
    const { h } = handlers(ports);
    const oct = (await ports.repo.getInvoice(OCT))!.lines.find((l) => l.contest?.state === 'OPEN')!;
    expect(await h.answerBlocker({ payload: { invoiceId: OCT, lineId: oct.id, answer: 'UPHOLD' }, context: ctx() })).toMatchObject({ status: 'ok', result: { ok: true } });
    // Fair-Pay first: line 9 is conceded; line 30 is contested and upheld; line 34 still waits on bugs, so short-pay waits too.
    const l9 = (await ports.repo.getInvoice(NOV))!.lines.find((l) => l.lineNo === 9)!;
    expect(await h.lineAction({ payload: { lineId: l9.id, action: 'CONCEDE' }, context: ctx() })).toMatchObject({ result: { ok: true } });
    const r = (await h.moveTo({ payload: { role: 'shortPay' }, context: ctx() })) as { result: { ok: boolean } };
    expect(r.result.ok).toBe(true);
    expect((await ports.repo.getInvoice(NOV))!.lines.find((l) => l.lineNo === 17)!.state).toBe('SETTLED');
  });

  it('refuses to answer a contest on another vendor\'s invoice', async () => {
    const ports = await matched();
    const { h } = handlers(ports);
    const r = await h.answerBlocker({ payload: { invoiceId: 'ffffffffffffffffffff', lineId: 'x', answer: 'UPHOLD' }, context: ctx() });
    expect(r).toMatchObject({ status: 'forbidden' });
  });

  it('without gate statuses on the project the panel applies the same gate itself and says so', async () => {
    const ports = await matched();
    const { h, posted } = handlers(ports, () => ({ status: 204 }), false);
    const r = await h.moveTo({ payload: { role: 'shortPay' }, context: ctx() });
    expect(posted).toEqual([]);
    expect(r).toMatchObject({ status: 'ok', via: 'panel', result: { ok: false, code: 'BUYER_ARREARS' } });
  });

  it('rejects unknown actions and roles', async () => {
    const ports = await matched();
    const { h } = handlers(ports);
    expect(await h.lineAction({ payload: { lineId: 'x', action: 'SHORT_PAY' }, context: ctx() })).toMatchObject({ status: 'invalid' });
    expect(await h.moveTo({ payload: { role: 'inReview' }, context: ctx() })).toMatchObject({ status: 'invalid' });
  });

  it('getPanel reports the gates and the earlier contest the buyer owes', async () => {
    const ports = await matched();
    const { h } = handlers(ports);
    const r = (await h.getPanel({ context: ctx() })) as { invoice: { gates: { shortPay: { allowed: boolean; code: string } }; buyerOwes: { invoiceId: string; lineNo: number }[] } };
    expect(r.invoice.gates.shortPay).toMatchObject({ allowed: false, code: 'BUYER_ARREARS' });
    expect(r.invoice.buyerOwes).toEqual([expect.objectContaining({ invoiceId: OCT, lineNo: 12 })]);
  });

  it('recheck tells the panel a milestone still waits on Jira, so it can keep re-checking while the search index lags', async () => {
    const ports = await matched();
    const { h } = handlers(ports);
    // The bugs were closed but Jira's search still counts them as open: no change, milestone still pending.
    const lagging = await h.recheck({ context: ctx() });
    expect(lagging).toMatchObject({ status: 'ok', result: { ok: true, changed: 0 }, milestonePending: true });
    // The index caught up: the milestone line changes and nothing is pending any more, so the panel stops.
    ports.setCounts(fx.countsAfter);
    const caughtUp = await h.recheck({ context: ctx() });
    expect(caughtUp).toMatchObject({ status: 'ok', result: { ok: true, changed: 1 }, milestonePending: false });
  });
});
