// Rovo / MCP actions for Checkweigher: read the work item as the caller first, prefer the agent's Jira context,
// return readable data matching the golden receipt, and refuse what the caller cannot see.
import { describe, expect, it } from 'vitest';
import { DEMO_TEST_ANCHOR, demoFixture } from '../../src/core/fixtures/demo';
import type { JiraCall } from '../../src/jira/client';
import { billedFor, getReceipt, vendorScorecard, type ActionDeps } from '../../src/rovo/actions';
import { demoInvoiceCsv, seedDemoAppData } from '../../src/seed/appData';
import { ingestInvoice } from '../../src/usecases/ingestInvoice';
import { panelView } from '../../src/usecases/panelView';
import { runMatch } from '../../src/usecases/runMatch';
import { memoryPorts, type MemoryPorts } from '../fakes/memoryPorts';

const fx = demoFixture(DEMO_TEST_ANCHOR);
const NOV = fx.november.header.invoiceId;

async function matched(): Promise<MemoryPorts> {
  const ports = memoryPorts(fx);
  await seedDemoAppData(ports.repo, fx, ['acc-vendor'], '2026-11-30T08:00:00.000Z');
  await ingestInvoice(ports, { issueKey: 'SRVI-7', reporterAccountId: 'acc-vendor', csv: demoInvoiceCsv(fx), source: 'demo', actor: { accountId: 'acc-vendor', type: 'simulated' } });
  await runMatch(ports, NOV);
  return ports;
}

/** The caller can see every work item except those in `hidden`. */
function deps(ports: MemoryPorts, hidden: string[] = [], ready = true): ActionDeps & { reads: string[] } {
  const reads: string[] = [];
  const userJira: JiraCall = async (method, path) => {
    const key = /\/issue\/([^?/]+)/.exec(path.value)?.[1] ?? '';
    reads.push(key);
    return method === 'GET' && key && !hidden.includes(key) ? { status: 200, body: { key } } : { status: 404, body: {} };
  };
  return { ports, userJira, ensureSchema: async () => ready, reads };
}

describe('Checkweigher Rovo actions', () => {
  it('get-receipt returns the golden receipt: 4 lines flagged, $9,120 disputed, release allowed', async () => {
    const d = deps(await matched());
    const r = (await getReceipt({ issueKey: 'srvi-7' }, d)) as Record<string, any>;
    expect(r).toMatchObject({ issueKey: 'SRVI-7', status: 'in review', checked: '34 of 34 lines' });
    expect(r.totals.disputed).toBe('$9,120.00');
    expect(r.lineCounts).toMatchObject({ clean: 30, 'flagged, waiting for the vendor': 4 });
    expect(r.linesNeedingAttention).toHaveLength(4);
    expect(r.nextSteps.release.allowed).toBe(true);
    expect(r.nextSteps.close.allowed).toBe(false);
    expect(d.reads).toEqual(['SRVI-7']);
  });

  it("prefers the agent's Jira context over the LLM-supplied key", async () => {
    const d = deps(await matched());
    const r = (await getReceipt({ issueKey: 'SRVI-999', context: { jira: { issueKey: 'SRVI-7' } } }, d)) as Record<string, unknown>;
    expect(r.issueKey).toBe('SRVI-7');
  });

  it('refuses a work item the caller cannot see, a malformed key, and answers "preparing" before the schema exists', async () => {
    const ports = await matched();
    expect(await getReceipt({ issueKey: 'SRVI-7' }, deps(ports, ['SRVI-7']))).toMatch(/cannot see SRVI-7/);
    expect(await getReceipt({ issueKey: 'drop table' }, deps(ports))).toMatch(/Give the key/);
    expect(await getReceipt({ issueKey: 'SRVI-7' }, deps(ports, [], false))).toMatch(/preparing/);
    expect(await getReceipt({ issueKey: 'SRVI-8' }, deps(ports))).toMatch(/has no invoice/);
  });

  it('billed-for lists the lines that billed a ticket, and hides invoices the caller cannot see', async () => {
    const ports = await matched();
    const view = (await panelView(ports, 'SRVI-7'))!;
    const ticket = view.lines.find((l) => l.ticketKey)!.ticketKey!;
    const expected = view.lines.filter((l) => l.ticketKey === ticket);
    const r = (await billedFor({ ticketKey: ticket }, deps(ports))) as Record<string, any>;
    expect(r.ticket).toBe(ticket);
    expect(r.lines.map((l: { line: number }) => l.line)).toEqual(expected.map((l) => l.lineNo));
    expect(r.lines[0]).toMatchObject({ invoice: view.invoiceNumber, invoiceWorkItem: 'SRVI-7' });
    expect(await billedFor({ ticketKey: ticket }, deps(ports, ['SRVI-7']))).toMatch(/1 invoice\(s\) you cannot see/);
    expect(await billedFor({ ticketKey: 'CHK-99999' }, deps(ports))).toMatch(/No invoice has billed CHK-99999/);
  });

  it('billed-for takes the ticket from the context when no ticketKey is given', async () => {
    const ports = await matched();
    const ticket = (await panelView(ports, 'SRVI-7'))!.lines.find((l) => l.ticketKey)!.ticketKey!;
    const r = (await billedFor({ context: { jira: { issueKey: ticket } } }, deps(ports))) as Record<string, unknown>;
    expect(r.ticket).toBe(ticket);
  });

  it('vendor-scorecard reports the rates as percentages with plain definitions', async () => {
    const r = (await vendorScorecard({ issueKey: 'SRVI-7' }, deps(await matched()))) as Record<string, any>;
    expect(r.vendor).toBeTruthy();
    expect(r.cleanLineRatePercent).toBeGreaterThan(0);
    expect(r.cleanLineRatePercent).toBeLessThanOrEqual(100);
    expect(r.invoices.length).toBeGreaterThanOrEqual(1);
    expect(r.definitions.buyerOverturnRate).toMatch(/contests the buyer lost/);
  });
});
