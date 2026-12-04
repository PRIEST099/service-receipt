// The sr-gate validator and the issue-updated trigger: they read only the stored seed and SQL, allow every
// transition they do not own, refuse a gated one with the gate's own message, never throw, and the trigger
// applies the gate's effect idempotently.
import { describe, expect, it } from 'vitest';
import { DEMO_TEST_ANCHOR, demoFixture } from '../../src/core/fixtures/demo';
import type { JiraCall } from '../../src/jira/client';
import { demoInvoiceCsv, seedDemoAppData } from '../../src/seed/appData';
import type { SeedState } from '../../src/seed/jiraSeed';
import { ingestInvoice } from '../../src/usecases/ingestInvoice';
import { applyLineAction } from '../../src/usecases/lineActions';
import { runMatch } from '../../src/usecases/runMatch';
import { onIssueUpdated, validateTransition } from '../../src/validators/gate';
import { memoryPorts, type MemoryPorts } from '../fakes/memoryPorts';

const fx = demoFixture(DEMO_TEST_ANCHOR);
const NOV = fx.november.header.invoiceId;
const OCT = fx.october.header.invoiceId;
const seed = {
  invoiceProject: { key: 'SRVI' },
  gate: { statuses: { inReview: { statusId: '10001', transitionId: '951' }, shortPay: { statusId: '10303', transitionId: '961' }, closed: { statusId: '10304', transitionId: '971' } } },
} as unknown as SeedState;

async function matched(): Promise<MemoryPorts> {
  const ports = memoryPorts(fx);
  await seedDemoAppData(ports.repo, fx, ['acc-vendor'], '2026-11-30T08:00:00.000Z');
  await ingestInvoice(ports, { issueKey: 'SRVI-7', reporterAccountId: 'acc-vendor', csv: demoInvoiceCsv(fx), source: 'demo', actor: { accountId: 'acc-vendor', type: 'simulated' } });
  await runMatch(ports, NOV);
  ports.setNow('2026-12-01T10:00:00.000Z');
  return ports;
}
const args = (to: unknown, key = 'SRVI-7') => ({ issue: { key }, transition: { to } });

describe('sr-gate validator', () => {
  it('refuses Short-pay approved with the BUYER_ARREARS reason while October is unanswered', async () => {
    const ports = await matched();
    const r = await validateTransition(args({ id: '10303' }), { ports, getSeed: async () => seed });
    expect(r.result).toBe(false);
    expect(r.errorMessage).toMatch(/^Service Receipt cannot approve the short-pay yet\./);
  });

  it('accepts the status id as an object or a plain string', async () => {
    const ports = await matched();
    expect((await validateTransition(args('10304'), { ports, getSeed: async () => seed })).result).toBe(false);
  });

  it('allows transitions it does not own, issues without an invoice, and sites without the seed', async () => {
    const ports = await matched();
    expect(await validateTransition(args({ id: '10001' }), { ports, getSeed: async () => seed })).toEqual({ result: true });
    expect(await validateTransition(args({ id: '10303' }, 'SRVI-99'), { ports, getSeed: async () => seed })).toEqual({ result: true });
    expect(await validateTransition(args({ id: '10303' }), { ports, getSeed: async () => null })).toEqual({ result: true });
  });

  it('never throws: a storage failure holds the move with our own message, not Jira\'s generic one', async () => {
    const ports = await matched();
    const broken = { ...ports, repo: { ...ports.repo, invoiceForIssue: async () => { throw new Error('sql down'); } } } as MemoryPorts;
    const r = await validateTransition(args({ id: '10303' }), { ports: broken, getSeed: async () => seed });
    expect(r).toEqual({ result: false, errorMessage: expect.stringMatching(/^Service Receipt could not check this invoice/) });
  });

  it('allows the short-pay once the buyer answered October and Fair-Pay is cleared', async () => {
    const ports = await matched();
    const oct = (await ports.repo.getInvoice(OCT))!.lines.find((l) => l.contest?.state === 'OPEN')!;
    await applyLineAction(ports, OCT, oct.id, { type: 'UPHOLD' }, { accountId: 'b', type: 'user' });
    const l9 = (await ports.repo.getInvoice(NOV))!.lines.find((l) => l.lineNo === 9)!;
    await applyLineAction(ports, NOV, l9.id, { type: 'CONCEDE' }, { accountId: 'b', type: 'user' });
    expect(await validateTransition(args({ id: '10303' }), { ports, getSeed: async () => seed })).toEqual({ result: true });
  });
});

describe('issue-updated trigger', () => {
  const jiraAt = (statusId: string): JiraCall => async () => ({ status: 200, body: { fields: { status: { id: statusId } } } });

  it('applies the short-pay once Jira accepted the move, and a repeat changes nothing', async () => {
    const ports = await matched();
    const oct = (await ports.repo.getInvoice(OCT))!.lines.find((l) => l.contest?.state === 'OPEN')!;
    await applyLineAction(ports, OCT, oct.id, { type: 'UPHOLD' }, { accountId: 'b', type: 'user' });
    const l9 = (await ports.repo.getInvoice(NOV))!.lines.find((l) => l.lineNo === 9)!;
    await applyLineAction(ports, NOV, l9.id, { type: 'CONCEDE' }, { accountId: 'b', type: 'user' });
    const deps = { ports, getSeed: async () => seed, appJira: jiraAt('10303') };
    expect(await onIssueUpdated({ issue: { key: 'SRVI-7' }, atlassianId: 'acc-buyer' }, deps)).toMatch(/^SHORT_PAY applied \([1-9]/);
    expect(await onIssueUpdated({ issue: { key: 'SRVI-7' }, atlassianId: 'acc-buyer' }, deps)).toBe('SHORT_PAY applied (0)');
    expect((await ports.repo.getInvoice(NOV))!.lines.find((l) => l.lineNo === 17)!.state).toBe('SETTLED');
  });

  it('ignores other projects and other statuses', async () => {
    const ports = await matched();
    expect(await onIssueUpdated({ issue: { key: 'CHK-4' } }, { ports, getSeed: async () => seed, appJira: jiraAt('10303') })).toBe('ignored');
    expect(await onIssueUpdated({ issue: { key: 'SRVI-7' } }, { ports, getSeed: async () => seed, appJira: jiraAt('10001') })).toBe('not a gated status');
  });
});
