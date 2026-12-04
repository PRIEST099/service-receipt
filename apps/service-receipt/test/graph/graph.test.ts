// Teamwork Graph layer (DECISIONS.md M5-2): the receipt Document is a whitelist linked to the billed tickets, the
// Fair-Pay graph walk finds the person's comment on a sibling ticket, and the connector never breaks the core path.
import { describe, expect, it } from 'vitest';
import { DEMO_TEST_ANCHOR, demoFixture } from '../../src/core/fixtures/demo';
import { CONNECTION_KEY, deleteReceiptForIssue, handleConnectionChange, indexStatus, lastPush, pushReceipt, type GraphClient, type Kv } from '../../src/graph/connector';
import { commentRelation, graphFairPay, relatedCommentsQuery, type TwgCall } from '../../src/graph/fairPayGraph';
import { receiptDocument, receiptText } from '../../src/graph/receiptDoc';
import { demoInvoiceCsv, seedDemoAppData } from '../../src/seed/appData';
import { ingestInvoice } from '../../src/usecases/ingestInvoice';
import { runMatch } from '../../src/usecases/runMatch';
import { memoryPorts, type MemoryPorts } from '../fakes/memoryPorts';

const fx = demoFixture(DEMO_TEST_ANCHOR);
const NOV = fx.november.header.invoiceId;
const NOW = '2026-12-01T10:00:00.000Z';

async function matched(): Promise<MemoryPorts> {
  const ports = memoryPorts(fx);
  await seedDemoAppData(ports.repo, fx, ['acc-vendor'], '2026-11-30T08:00:00.000Z');
  await ingestInvoice(ports, { issueKey: 'SRVI-7', reporterAccountId: 'acc-vendor', csv: demoInvoiceCsv(fx), source: 'demo', actor: { accountId: 'acc-vendor', type: 'simulated' } });
  await runMatch(ports, NOV);
  ports.setNow(NOW);
  return ports;
}

function memKv(): Kv & { map: Map<string, unknown> } {
  const map = new Map<string, unknown>();
  return { map, get: async <T>(k: string) => map.get(k) as T | undefined, set: async (k, v) => void map.set(k, v), delete: async (k) => void map.delete(k) };
}

describe('receipt Document', () => {
  it('is linked to the request and every billed ticket, and carries no amounts or people', async () => {
    const ports = await matched();
    const snap = (await ports.repo.getInvoice(NOV))!;
    const doc = receiptDocument({ snap, vendorName: 'Brightline Digital (demo vendor)', requestKey: 'SRVI-7', siteUrl: 'https://x.atlassian.net', now: NOW, viewers: ['acc-buyer', 'acc-buyer', 'acc-agent'] });
    expect(doc.id).toBe(`receipt-${NOV}`);
    expect(doc.url).toBe('https://x.atlassian.net/browse/SRVI-7');
    expect(doc.updateSequenceNumber).toBe(Date.parse(NOW));
    expect(doc.permissions[0]!.accessControls[0]!.principals).toEqual([
      { type: 'USER', atlassianAccountId: 'acc-buyer' },
      { type: 'USER', atlassianAccountId: 'acc-agent' },
    ]);
    const keys = doc.associations.set[0]!.values as string[];
    expect(doc.associations.set[0]!.associationType).toBe('issueIdOrKeys');
    expect(keys[0]).toBe('SRVI-7');
    expect(keys).toContain(snap.lines.find((l) => l.lineNo === 17)!.ticketKey);
    expect(keys.length).toBe(1 + new Set(snap.lines.map((l) => l.ticketKey).filter(Boolean)).size);
    const text = receiptText({ snap, vendorName: 'Brightline Digital (demo vendor)', requestKey: 'SRVI-7', siteUrl: '', now: NOW, viewers: [] });
    expect(text).toContain('30 clean');
    expect(text).toContain('4 flagged');
    expect(text).toMatch(/line 17 \(ticket [A-Z]+-\d+\): billed twice/);
    expect(text).not.toMatch(/\$|\d+\.\d\d/);
    for (const name of ['Priya', 'Tomas', 'Mei', 'Jonas', 'Ada', 'Leo']) expect(text).not.toContain(name);
  });
});

describe('Fair-Pay from the graph', () => {
  const leo = { displayName: 'Leo Martin', alias: 'bl-leo' };

  it('counts authorship only by account; a name in the text is a mention, and never when someone else wrote it', () => {
    expect(commentRelation({ content: 'nothing', author: { id: 'ari:cloud:identity::user/acc-leo' } }, { ...leo, accountId: 'acc-leo' })).toBe('AUTHOR');
    expect(commentRelation({ content: 'bl-leo reviewed the approach on this ticket.', author: null }, leo)).toBe('MENTION');
    expect(commentRelation({ content: 'Leo Martin left notes.' }, leo)).toBe('MENTION');
    expect(commentRelation({ content: 'bl-leonard did it' }, leo)).toBe('NO');
    // The buyer asking about the person is not the person's footprint.
    expect(commentRelation({ content: 'Did bl-leo ever touch this?', author: { id: 'ari:cloud:identity::user/acc-buyer', name: 'Buyer' } }, leo)).toBe('NO');
    // A display-name match on the author is not proof of authorship either.
    expect(commentRelation({ content: '', author: { id: 'ari:x', name: 'leo martin' } }, leo)).toBe('NO');
  });

  it('walks ticket, parent and siblings in three requests and finds the sibling comment (as on the live site)', async () => {
    const calls: { op: string; vars: Record<string, unknown> }[] = [];
    const tw: TwgCall = async (_q, vars, op) => {
      calls.push({ op, vars });
      if (op === 'svcreceipt_fairpayTicket')
        return { data: { parent: { edges: [{ node: { id: 'ari:e1', key: 'CHK-1', summary: 'Checkout redesign' } }] }, linked: { edges: [] }, comments: { edges: [] }, prs: { edges: [] } } };
      if (op === 'svcreceipt_fairpaySiblings')
        return { data: { kids: { edges: ['CHK-12', 'CHK-13', 'CHK-14'].map((k) => ({ node: { id: `ari:${k}`, key: k } })) } } };
      return {
        data: {
          c0: { edges: [] },
          c1: { edges: [] },
          c2: { edges: [{ node: { id: 'cm1', content: 'bl-leo reviewed the approach on this ticket and left notes for the team.', createdAt: '2026-12-03T14:56:30Z', author: null } }] },
        },
      };
    };
    const r = await graphFairPay(tw, '4f2e172a-712f-47e0-b857-bc79f30dc6dc', { issueId: '66419', key: 'CHK-12' }, leo);
    expect(calls.map((c) => c.op)).toEqual(['svcreceipt_fairpayTicket', 'svcreceipt_fairpaySiblings', 'svcreceipt_fairpayRelated']);
    expect(calls[0]!.vars['id']).toBe('ari:cloud:jira:4f2e172a-712f-47e0-b857-bc79f30dc6dc:issue/66419');
    expect(Object.keys(calls[2]!.vars).sort()).toEqual(['r0', 'r1', 'r2', 'since']); // parent + two siblings; CHK-12 itself excluded
    expect(r.status).toBe('FOUND');
    expect(r.items).toEqual([{ kind: 'MENTIONED_ON_RELATED', ticketKey: 'CHK-14', summary: 'A comment on CHK-14, in the same epic as CHK-12, names Leo Martin', at: '2026-12-03T14:56:30Z' }]);
    expect(r.relatedChecked).toBe(3);
    // The same comment after the invoice's evidence cutoff is not evidence.
    const late = await graphFairPay(tw, 'c', { issueId: '66419', key: 'CHK-12' }, leo, { cutoffMs: Date.parse('2026-12-01T00:00:00Z') });
    expect(late.status).toBe('NONE');
    expect(late.message).toContain('before the evidence cutoff');
  });

  it('never reports "nothing found" when a later request errors (HTTP 200 errors), and says when a find is partial', async () => {
    const ticket = { data: { parent: { edges: [{ node: { id: 'ari:e1', key: 'CHK-1' } }] }, linked: { edges: [] }, comments: { edges: [] }, prs: { edges: [] } } };
    const throttled: TwgCall = async (_q, _v, op) =>
      op === 'svcreceipt_fairpayTicket' ? ticket : op === 'svcreceipt_fairpaySiblings' ? { data: { kids: { edges: [{ node: { id: 'ari:s', key: 'CHK-2' } }] } } } : { data: null, errors: [{ message: 'slow down', extensions: { code: 'RATE_LIMIT_EXCEEDED' } }] };
    const r = await graphFairPay(throttled, 'c', { issueId: '1', key: 'CHK-12' }, leo);
    expect(r.status).toBe('UNAVAILABLE');
    expect(r.message).toContain('RATE_LIMIT_EXCEEDED');
    const partialTicket = { data: { ...ticket.data, comments: { edges: [{ node: { content: 'bl-leo was here', createdAt: '2026-11-20T00:00:00Z' } }] } } };
    const partial: TwgCall = async (_q, _v, op) => (op === 'svcreceipt_fairpayTicket' ? partialTicket : { data: null, errors: [{ message: 'x', extensions: { code: 'FORBIDDEN' } }] });
    const p = await graphFairPay(partial, 'c', { issueId: '1', key: 'CHK-12' }, leo);
    expect(p.status).toBe('FOUND');
    expect(p.message).toContain('partial');
    const fieldError: TwgCall = async () => ({ data: { ...ticket.data }, errors: [{ message: 'scope', extensions: { code: 'FORBIDDEN' } }] });
    expect((await graphFairPay(fieldError, 'c', { issueId: '1', key: 'CHK-12' }, leo)).status).toBe('UNAVAILABLE');
  });

  it('counts a pull request only when its author is the person account, not a matching display name', async () => {
    const prs = (author: { id?: string; name?: string }) => async () => ({ data: { parent: { edges: [] }, linked: { edges: [] }, comments: { edges: [] }, prs: { edges: [{ node: { id: 'pr1', displayName: 'Fix contrast', createdAt: '2026-11-20T00:00:00Z', author } }] } } });
    expect((await graphFairPay(prs({ name: 'Leo Martin' }) as TwgCall, 'c', { issueId: '1', key: 'CHK-12' }, leo)).status).toBe('NONE');
    const own = await graphFairPay(prs({ id: 'ari:cloud:identity::user/acc-leo' }) as TwgCall, 'c', { issueId: '1', key: 'CHK-12' }, { ...leo, accountId: 'acc-leo' });
    expect(own.items[0]!.kind).toBe('LINKED_PULL_REQUEST');
  });

  it('reports NONE with nothing found, and UNAVAILABLE on errors or throws, never failing', async () => {
    const empty: TwgCall = async () => ({ data: { parent: { edges: [] }, linked: { edges: [] }, comments: { edges: [] }, prs: { edges: [] } } });
    expect((await graphFairPay(empty, 'c', { issueId: '1', key: 'CHK-1' }, leo)).status).toBe('NONE');
    const denied: TwgCall = async () => ({ data: null, errors: [{ message: 'scope missing', extensions: { code: 'FORBIDDEN' } }] });
    const d = await graphFairPay(denied, 'c', { issueId: '1', key: 'CHK-1' }, leo);
    expect(d).toMatchObject({ status: 'UNAVAILABLE', items: [] });
    expect(d.message).toContain('FORBIDDEN');
    const boom: TwgCall = async () => {
      throw new Error('network');
    };
    expect((await graphFairPay(boom, 'c', { issueId: '1', key: 'CHK-1' }, leo)).status).toBe('UNAVAILABLE');
  });

  it('passes related ids as variables, never inlined in the query text', () => {
    const q = relatedCommentsQuery(2);
    expect(q).toContain('$r0: ID!');
    expect(q).toContain('c1: jiraWorkItemComments(id: $r1');
    expect(q).toMatch(/^query svcreceipt_fairpayRelated\(/);
  });
});

describe('connector', () => {
  it('stores the connection on CREATED or UPDATED (flat or nested payload) and forgets it on DELETED', async () => {
    const kv = memKv();
    expect(await handleConnectionChange(kv, { action: 'CREATED', connectionId: 'conn-1', name: 'Receipts' })).toBe('STORED');
    expect((kv.map.get(CONNECTION_KEY) as { connectionId: string }).connectionId).toBe('conn-1');
    expect(await handleConnectionChange(kv, { body: { action: 'UPDATED', connectionId: 'conn-2' } })).toBe('STORED');
    expect((kv.map.get(CONNECTION_KEY) as { connectionId: string }).connectionId).toBe('conn-2');
    expect(await handleConnectionChange(kv, { action: 'DELETED' })).toBe('REMOVED');
    expect(kv.map.has(CONNECTION_KEY)).toBe(false);
    expect(await handleConnectionChange(kv, { action: 'SOMETHING' })).toBe('IGNORED');
  });

  it('pushes nothing before an admin connects, then pushes the receipt and records it', async () => {
    const ports = await matched();
    const kv = memKv();
    const sent: unknown[] = [];
    const graph: GraphClient = {
      setObjects: async (req) => {
        sent.push(req);
        return { success: true, results: { accepted: [{}], rejected: [] } };
      },
      getObjectIndexStatusByExternalId: async () => ({ success: true, status: 'NOT_INDEXED' }),
    };
    const deps = { ports, kv, graph, siteUrl: async () => 'https://x.atlassian.net/', requestInfo: async () => ({ issueId: '10001', reporter: 'acc-reporter' }), canBrowse: async () => true };
    expect(await pushReceipt(deps, NOV)).toEqual({ skipped: 'not connected' });
    expect(sent).toHaveLength(0);
    expect(await indexStatus(kv, graph, NOV)).toBe('NOT_CONNECTED');
    await handleConnectionChange(kv, { action: 'CREATED', connectionId: 'conn-1' });
    const r = await pushReceipt(deps, NOV);
    expect(r).toMatchObject({ ok: true, requestKey: 'SRVI-7', externalId: `receipt-${NOV}` });
    expect((sent[0] as { connectionId: string }).connectionId).toBe('conn-1');
    expect((sent[0] as { objects: { url: string }[] }).objects[0]!.url).toBe('https://x.atlassian.net/browse/SRVI-7');
    expect(await lastPush(kv, NOV)).toMatchObject({ ok: true });
    // Visible to the reporter and to whoever acted on it, never to the whole workspace.
    await pushReceipt(deps, NOV, 'acc-buyer-1');
    const principals = (sent[1] as { objects: { permissions: { accessControls: { principals: unknown[] }[] }[] }[] }).objects[0]!.permissions[0]!.accessControls[0]!.principals;
    expect(principals).toEqual([{ type: 'USER', atlassianAccountId: 'acc-reporter' }, { type: 'USER', atlassianAccountId: 'acc-buyer-1' }]);
    // A simulated vendor actor is never recorded as a viewer.
    await pushReceipt(deps, NOV, 'simulated:vendor-brightline');
    expect(kv.map.get(`graph:viewers:${NOV}`)).toEqual(['acc-buyer-1']);
    expect(await indexStatus(kv, graph, NOV)).toBe('NOT_INDEXED');
  });

  it('records a refusal and survives an SDK throw without failing the caller', async () => {
    const ports = await matched();
    const kv = memKv();
    await handleConnectionChange(kv, { action: 'CREATED', connectionId: 'conn-1' });
    const refusing: GraphClient = { setObjects: async () => ({ success: true, results: { rejected: [{ error: 'bad field' }] } }), getObjectIndexStatusByExternalId: async () => ({ success: false, error: 'x' }) };
    const r = await pushReceipt({ ports, kv, graph: refusing, siteUrl: async () => 'https://x', requestInfo: async () => ({ issueId: '10001', reporter: 'acc-reporter' }), canBrowse: async () => true }, NOV);
    expect(r).toMatchObject({ ok: false });
    expect((r as { message: string }).message).toContain('bad field');
    const throwing: GraphClient = {
      setObjects: async () => {
        throw new Error('429');
      },
      getObjectIndexStatusByExternalId: async () => {
        throw new Error('429');
      },
    };
    expect(await pushReceipt({ ports, kv, graph: throwing, siteUrl: async () => 'https://x', requestInfo: async () => ({ issueId: '10001', reporter: 'acc-reporter' }), canBrowse: async () => true }, NOV)).toEqual({ skipped: 'error: 429' });
    expect(await indexStatus(kv, throwing, NOV)).toBe('ERROR: 429');
  });
});

describe('panel graphEvidence', () => {
  it('looks up the line ticket as the caller and returns the graph result; never needs the graph to answer', async () => {
    const { createPanelHandlers } = await import('../../src/resolvers/panel');
    const ports = await matched();
    const snap = (await ports.repo.getInvoice(NOV))!;
    const line9 = snap.lines.find((l) => l.lineNo === 9)!;
    const userJira = async (method: string, path: { value: string }) =>
      path.value.startsWith(`/rest/api/3/issue/${line9.ticketKey}`) ? { status: 200, body: { id: '66419' } } : { status: 200, body: { fields: { reporter: { accountId: 'acc-vendor' } } } };
    const ops: string[] = [];
    const twg: TwgCall = async (_q, _v, op) => {
      ops.push(op);
      return { data: { parent: { edges: [] }, linked: { edges: [] }, comments: { edges: [{ node: { content: `${'bl-leo'} checked contrast ratios.`, createdAt: '2026-11-20T00:00:00Z' } }] }, prs: { edges: [] } } };
    };
    const base = { ports, userJira: userJira as never, ensureSchema: async () => true, getSetup: async () => ({}), saveSetup: async (p: object) => p, appJira: async () => ({ status: 404, body: {} }), getSeed: async () => null };
    const ctx = { accountId: 'acc-buyer', accountType: 'licensed', cloudId: '4f2e172a-712f-47e0-b857-bc79f30dc6dc', extension: { issue: { key: 'SRVI-7' } } };
    const r = (await createPanelHandlers({ ...base, twg }).graphEvidence({ payload: { lineId: line9.id }, context: ctx })) as { status: string; graph: { status: string; items: { kind: string }[] } };
    expect(r.status).toBe('ok');
    expect(ops[0]).toBe('svcreceipt_fairpayTicket');
    expect(r.graph.status).toBe('FOUND');
    expect(r.graph.items[0]!.kind).toBe('MENTIONED_ON_TICKET');
    const off = (await createPanelHandlers(base).graphEvidence({ payload: { lineId: line9.id }, context: ctx })) as { graph: { status: string } };
    expect(off.graph.status).toBe('UNAVAILABLE');
    const bad = (await createPanelHandlers({ ...base, twg }).graphEvidence({ payload: { lineId: 'nope' }, context: ctx })) as { status: string };
    expect(bad.status).toBe('invalid');
  });
});

describe('review fixes', () => {
  it('never echoes a milestone id the contract does not define (vendor free text)', async () => {
    const ports = await matched();
    const snap = (await ports.repo.getInvoice(NOV))!;
    const ms = snap.lines.find((l) => l.kind === 'MILESTONE')!;
    const hostile = { ...snap, lines: snap.lines.map((l) => (l.id === ms.id ? { ...l, milestoneId: 'Phase 2 - Jane Doe - $48,000 fixed fee', state: 'FLAGGED' as const } : l)) };
    const text = receiptText({ snap: hostile, vendorName: 'V', requestKey: 'SRVI-7', siteUrl: '', now: NOW, viewers: [], knownMilestones: ['MS-SEV1'] });
    expect(text).not.toContain('Jane');
    expect(text).not.toContain('48,000');
    expect(text).toMatch(/line \d+ \(a milestone\)/);
    const known = receiptText({ snap, vendorName: 'V', requestKey: 'SRVI-7', siteUrl: '', now: NOW, viewers: [], knownMilestones: [ms.milestoneId!] });
    expect(known).toContain(`milestone ${ms.milestoneId}`);
  });

  it('skips the push when the site URL is not https or nobody can be named as a viewer', async () => {
    const ports = await matched();
    const kv = memKv();
    await handleConnectionChange(kv, { action: 'CREATED', connectionId: 'conn-1' });
    let calls = 0;
    const graph: GraphClient = { setObjects: async () => (calls++, { success: true }), getObjectIndexStatusByExternalId: async () => ({ success: true, status: 'INDEXED' }) };
    expect(await pushReceipt({ ports, kv, graph, siteUrl: async () => '', requestInfo: async () => ({ issueId: '10001', reporter: 'acc-r' }), canBrowse: async () => true }, NOV)).toEqual({ skipped: 'site URL unavailable' });
    expect(await pushReceipt({ ports, kv, graph, siteUrl: async () => 'https://x.atlassian.net', requestInfo: async () => ({ issueId: '10001', reporter: null }), canBrowse: async () => true }, NOV)).toEqual({ skipped: 'nobody to share the receipt with yet' });
    expect(calls).toBe(0);
  });
});

describe('viewers, deletion and ordering (second review)', () => {
  const okGraph = (sent: unknown[]): GraphClient => ({
    setObjects: async (req) => (sent.push(req), { success: true, results: { rejected: [] } }),
    getObjectIndexStatusByExternalId: async () => ({ success: true, status: 'INDEXED' }),
    deleteObjectsByExternalId: async (req) => (sent.push({ deleted: req }), { success: true }),
  });

  it('drops viewers who can no longer browse the request, for good; skips when the check itself fails', async () => {
    const ports = await matched();
    const kv = memKv();
    await handleConnectionChange(kv, { action: 'CREATED', connectionId: 'conn-1' });
    kv.map.set(`graph:viewers:${NOV}`, ['acc-gone', 'acc-stays']);
    const sent: unknown[] = [];
    const base = { ports, kv, graph: okGraph(sent), siteUrl: async () => 'https://x.atlassian.net', requestInfo: async () => ({ issueId: '10001', reporter: 'acc-reporter' }) };
    await pushReceipt({ ...base, canBrowse: async (a) => a !== 'acc-gone' }, NOV);
    const principals = (sent[0] as { objects: { permissions: { accessControls: { principals: { atlassianAccountId: string }[] }[] }[] }[] }).objects[0]!.permissions[0]!.accessControls[0]!.principals.map((p) => p.atlassianAccountId);
    expect(principals).toEqual(['acc-reporter', 'acc-stays']);
    expect(kv.map.get(`graph:viewers:${NOV}`)).toEqual(['acc-stays']);
    expect(await pushReceipt({ ...base, canBrowse: async () => null }, NOV)).toEqual({ skipped: 'permission check unavailable' });
    expect(sent).toHaveLength(1);
  });

  it('never lets a later push carry a lower sequence number, even in the same millisecond', async () => {
    const ports = await matched();
    const kv = memKv();
    await handleConnectionChange(kv, { action: 'CREATED', connectionId: 'conn-1' });
    const sent: { objects: { updateSequenceNumber: number }[] }[] = [];
    const deps = { ports, kv, graph: okGraph(sent as unknown[]), siteUrl: async () => 'https://x.atlassian.net', requestInfo: async () => ({ issueId: '10001', reporter: 'acc-reporter' }), canBrowse: async () => true };
    const r1 = await pushReceipt(deps, NOV);
    const r2 = await pushReceipt(deps, NOV);
    expect([r1, r2].map((r) => ('skipped' in r ? r.skipped : 'pushed'))).toEqual(['pushed', 'pushed']);
    expect(sent[1]!.objects[0]!.updateSequenceNumber).toBeGreaterThan(sent[0]!.objects[0]!.updateSequenceNumber);
  });

  it('deletes the receipt Document when its request is deleted, and forgets the records', async () => {
    const ports = await matched();
    const kv = memKv();
    await handleConnectionChange(kv, { action: 'CREATED', connectionId: 'conn-1' });
    kv.map.set(`graph:doc:${NOV}`, { ok: true });
    kv.map.set(`graph:viewers:${NOV}`, ['acc-a']);
    const sent: unknown[] = [];
    expect(await deleteReceiptForIssue({ ports, kv, graph: okGraph(sent) }, 'SRVI-7')).toBe('DELETED');
    expect(sent[0]).toEqual({ deleted: { objectType: 'atlassian:document', externalIds: [`receipt-${NOV}`], connectionId: 'conn-1' } });
    expect(kv.map.has(`graph:doc:${NOV}`)).toBe(false);
    expect(kv.map.has(`graph:viewers:${NOV}`)).toBe(false);
    expect(await deleteReceiptForIssue({ ports, kv, graph: okGraph(sent) }, 'SRVI-404')).toBe('NONE');
    const failing: GraphClient = { ...okGraph(sent), deleteObjectsByExternalId: async () => ({ success: false, error: 'nope' }) };
    expect(await deleteReceiptForIssue({ ports, kv, graph: failing }, 'SRVI-7')).toBe('FAILED');
  });
});
