// Use cases on in-memory ports (the real repo over the SQL fake): ingest the fixture CSV as the
// vendor's reporter, run the match worker, and land on judge-path step 3 (30 clean, 4 flagged,
// $86,400 invoiced, $9,120 disputed). Then the at-least-once cases: the same queue event twice, a
// worker stopped after N lines, a failed run and its retry, and the ingest refusals.
import { describe, expect, it } from 'vitest';
import { DEMO_TEST_ANCHOR, demoFixture } from '../../src/core/fixtures/demo';
import { EVENT_SCRIPT } from '../../src/core/fixtures/demoScript';
import { invoiceTotals } from '../../src/core/totals';
import type { RepoPort } from '../../src/ports';
import { demoInvoiceCsv, seedDemoAppData } from '../../src/seed/appData';
import { ingestInvoice } from '../../src/usecases/ingestInvoice';
import { runMatch } from '../../src/usecases/runMatch';
import { panelView } from '../../src/usecases/panelView';
import { memoryPorts, type MemoryPorts } from '../fakes/memoryPorts';

const fx = demoFixture(DEMO_TEST_ANCHOR);
const VENDOR_REPORTER = 'acc-vendor';
const step3 = EVENT_SCRIPT.find((s) => s.step === '3')!;

async function seeded(opts: Parameters<typeof memoryPorts>[1] = {}): Promise<MemoryPorts> {
  const ports = memoryPorts(fx, opts);
  await seedDemoAppData(ports.repo, fx, [VENDOR_REPORTER], '2026-11-30T08:00:00.000Z');
  return ports;
}

const ingest = (ports: MemoryPorts, csv = demoInvoiceCsv(fx), issueKey = 'VI-7', reporter: string | null = VENDOR_REPORTER) =>
  ingestInvoice(ports, { issueKey, reporterAccountId: reporter, csv, source: 'panel', actor: { accountId: 'acc-agent', type: 'user' } });

describe('ingestInvoice', () => {
  it('attributes the invoice to the reporter\'s vendor, stores 34 PENDING lines and queues one match', async () => {
    const ports = await seeded();
    const r = await ingest(ports);
    expect(r).toMatchObject({ ok: true, invoiceId: fx.november.header.invoiceId, state: 'RECEIVED', lineCount: 34, unchanged: false, queued: true });
    expect(r.ok && r.invoicedCents).toBe(8_640_000);
    expect(ports.pushed).toEqual([{ queue: 'match-q', body: { invoiceId: fx.november.header.invoiceId } }]);
    const snap = await ports.repo.getInvoice(fx.november.header.invoiceId);
    expect(snap!.lines).toHaveLength(34);
    expect(snap!.lines.every((l) => l.state === 'PENDING' && l.heldCents === l.invoicedCents)).toBe(true);
    expect(snap!.header.submittedAt).toBe(fx.november.header.submittedAt); // the adapter's clock, not the file
    expect(ports.sql.count('audit_events')).toBe(1);
  });

  it('is a no-op for the same bytes (and re-queues a match that never ran)', async () => {
    const ports = await seeded();
    await ingest(ports);
    const again = await ingest(ports);
    expect(again).toMatchObject({ ok: true, unchanged: true, queued: true });
    expect(ports.sql.count('invoice_lines')).toBe(34 + fx.october.lines.length);
  });

  it('refuses a reporter who is no vendor contact, a file that is too large and an empty file', async () => {
    const ports = await seeded();
    expect(await ingest(ports, demoInvoiceCsv(fx), 'VI-7', 'acc-stranger')).toMatchObject({ ok: false, code: 'NO_VENDOR' });
    expect(await ingest(ports, demoInvoiceCsv(fx), 'VI-7', null)).toMatchObject({ ok: false, code: 'NO_VENDOR' });
    expect(await ingest(ports, 'x'.repeat(262_145))).toMatchObject({ ok: false, code: 'TOO_LARGE' });
    expect(await ingest(ports, 'a;b;c\n')).toMatchObject({ ok: false, code: 'FILE_REFUSED' });
    expect(ports.pushed).toEqual([]);
  });

  it('refuses a vendor column that names another vendor (the file never chooses the vendor)', async () => {
    const ports = await seeded();
    const csv = demoInvoiceCsv(fx).replace(/,vendor-brightline,/g, ',vendor-other,');
    expect(await ingest(ports, csv)).toMatchObject({ ok: false, code: 'FILE_REFUSED' });
  });

  it('keeps one invoice number on one work item', async () => {
    const ports = await seeded();
    await ingest(ports);
    expect(await ingest(ports, demoInvoiceCsv(fx), 'VI-8')).toMatchObject({ ok: false, code: 'OTHER_ISSUE' });
  });

  it('replaces the lines of a changed file while nothing moved, and refuses once money moved', async () => {
    const ports = await seeded();
    await ingest(ports);
    await runMatch(ports, fx.november.header.invoiceId);
    const changed = demoInvoiceCsv(fx).replace('Cart API pagination', 'Cart API pagination v2');
    const r = await ingest(ports, changed);
    expect(r).toMatchObject({ ok: true, unchanged: false, state: 'RECEIVED', queued: true });
    expect((await ports.repo.getInvoiceRow(fx.november.header.invoiceId))!.matchSeq).toBe(1);
    await runMatch(ports, fx.november.header.invoiceId);
    expect((await ports.repo.getInvoiceRow(fx.november.header.invoiceId))!.matchSeq).toBe(2);
    // Money moves on line 1: now the file is locked.
    const snap = (await ports.repo.getInvoice(fx.november.header.invoiceId))!;
    const l = snap.lines[0]!;
    await ports.repo.updateLine(fx.november.header.invoiceId, { ...l, releasedCents: l.heldCents, heldCents: 0 as never, state: 'SETTLED' }, { state: l.state, heldCents: l.heldCents });
    expect(await ingest(ports, demoInvoiceCsv(fx))).toMatchObject({ ok: false, code: 'LOCKED' });
  });

  it('stores an invoice as BLOCKED_ARREARS while the vendor owes answers on an earlier invoice', async () => {
    const ports = await seeded();
    // Mark one October line FLAGGED: the vendor now owes an answer on an invoice submitted earlier.
    const oct = (await ports.repo.getInvoice(fx.october.header.invoiceId))!;
    const l = oct.lines[0]!;
    await ports.repo.updateLine(oct.header.invoiceId, { ...l, state: 'FLAGGED' }, { state: l.state, heldCents: l.heldCents });
    const r = await ingest(ports);
    expect(r).toMatchObject({ ok: true, state: 'BLOCKED_ARREARS', queued: false });
    expect(r.ok && r.gateMessage).toMatch(/line 1/);
    expect(ports.pushed).toEqual([]);
  });

  it('answers BUSY while another writer holds the invoice lock', async () => {
    const ports = await seeded();
    await ports.lock.acquire(`lock:invoice:${fx.november.header.invoiceId}`, 60_000, 'other');
    expect(await ingest(ports)).toMatchObject({ ok: false, code: 'BUSY' });
  });
});

describe('runMatch (match-q consumer use case)', () => {
  it('reaches judge-path step 3: 30 clean, 4 flagged, $86,400 held, $9,120 disputed', async () => {
    const ports = await seeded();
    await ingest(ports);
    expect(await runMatch(ports, fx.november.header.invoiceId)).toBe('DONE');
    const snap = (await ports.repo.getInvoice(fx.november.header.invoiceId))!;
    expect(snap.state).toBe('IN_REVIEW');
    const t = invoiceTotals(snap);
    expect([t.releasedCents, t.heldCents, t.disputedCents, t.creditedCents]).toEqual([
      step3.releasedCents, step3.heldCents, step3.disputedCents, step3.creditedCents,
    ]);
    const flagged = snap.lines.filter((l) => l.state === 'FLAGGED').map((l) => l.lineNo);
    expect(flagged).toEqual([9, 17, 30, 34]);
    expect(snap.lines.filter((l) => l.state === 'CLEAN')).toHaveLength(30);
    const line = (n: number) => snap.lines.find((l) => l.lineNo === n)!;
    expect(line(17).verdicts.find((v) => v.status !== 'SUPPORTED')!.rule).toBe('BILLED_TWICE');
    expect(line(17).verdicts.find((v) => v.rule === 'BILLED_TWICE')!.evidence.some((e) => e.type === 'ledgerLine')).toBe(true);
    expect(line(9).fairPay.map((f) => f.kind).sort()).toEqual(['COMMENTED_ON_SIBLING', 'REOPENED_IN_PERIOD']);
    expect(line(17).fairPay).toEqual([]);
    const row = (await ports.repo.getInvoiceRow(fx.november.header.invoiceId))!;
    expect([row.matchSeq, row.linesDone, row.matchedAt !== null]).toEqual([1, 34, true]);
    const view = (await panelView(ports, 'VI-7'))!;
    expect(view.counts).toMatchObject({ CLEAN: 30, FLAGGED: 4 });
    expect(view.totals.invoiced.text).toBe('$86,400.00');
    expect(view.totals.disputed.text).toBe('$9,120.00');
  });

  it('treats the same queue event delivered twice as a no-op', async () => {
    const ports = await seeded();
    await ingest(ports);
    expect(await runMatch(ports, fx.november.header.invoiceId)).toBe('DONE');
    const before = JSON.stringify(await ports.repo.getInvoice(fx.november.header.invoiceId));
    expect(await runMatch(ports, fx.november.header.invoiceId)).toBe('NOOP');
    expect(JSON.stringify(await ports.repo.getInvoice(fx.november.header.invoiceId))).toBe(before);
    expect(ports.evidenceCalls.collect).toBe(1);
  });

  it('resumes a worker stopped after N lines without applying MATCHED twice', async () => {
    let updates = 0;
    const stopAfter = 12;
    const ports = await seeded({
      repo: (r: RepoPort): RepoPort => ({
        ...r,
        async updateLine(...args) {
          if (++updates === stopAfter + 1) throw new Error('worker stopped');
          return r.updateLine(...args);
        },
        async setInvoiceState(id, from, to, extra) {
          // The stopped worker never records MATCH_FAILED: it simply dies mid-run.
          if (to === 'MATCH_FAILED' && updates === stopAfter + 1) throw new Error('worker gone');
          return r.setInvoiceState(id, from, to, extra);
        },
      }),
    });
    await ingest(ports);
    await expect(runMatch(ports, fx.november.header.invoiceId)).rejects.toThrow('worker gone');
    ports.locks.clear(); // the dead worker never released its lock; the TTL would expire it
    const mid = (await ports.repo.getInvoice(fx.november.header.invoiceId))!;
    expect(mid.state).toBe('MATCHING');
    expect(mid.lines.filter((l) => l.state !== 'PENDING')).toHaveLength(stopAfter);
    expect((await ports.repo.getInvoiceRow(fx.november.header.invoiceId))!.linesDone).toBe(stopAfter);
    expect(await runMatch(ports, fx.november.header.invoiceId)).toBe('DONE');
    const snap = (await ports.repo.getInvoice(fx.november.header.invoiceId))!;
    const t = invoiceTotals(snap);
    expect([t.heldCents, t.disputedCents]).toEqual([step3.heldCents, step3.disputedCents]);
    expect((await ports.repo.getInvoiceRow(fx.november.header.invoiceId))!.matchSeq).toBe(1);
  });

  it('moves to MATCH_FAILED when Jira evidence cannot be read, then succeeds on retry', async () => {
    const ports = await seeded();
    await ingest(ports);
    ports.failEvidence = new Error('Jira HTTP 503');
    expect(await runMatch(ports, fx.november.header.invoiceId)).toBe('FAILED');
    const failed = (await ports.repo.getInvoice(fx.november.header.invoiceId))!;
    expect(failed.state).toBe('MATCH_FAILED');
    expect(failed.lines.every((l) => l.state === 'PENDING')).toBe(true);
    ports.failEvidence = null;
    expect(await runMatch(ports, fx.november.header.invoiceId)).toBe('DONE');
    expect((await ports.repo.getInvoiceRow(fx.november.header.invoiceId))!).toMatchObject({ state: 'IN_REVIEW', matchSeq: 2 });
  });

  it('answers BUSY while the invoice is locked, and NOOP for an unknown invoice', async () => {
    const ports = await seeded();
    await ingest(ports);
    await ports.lock.acquire(`lock:invoice:${fx.november.header.invoiceId}`, 60_000, 'other');
    expect(await runMatch(ports, fx.november.header.invoiceId)).toBe('BUSY');
    expect(await runMatch(ports, '0'.repeat(20))).toBe('NOOP');
  });

  it('flags line 34 while 8 Sev-1 bugs are open and passes it when the count is 5', async () => {
    const ports = await seeded();
    ports.setCounts(fx.countsAfter);
    await ingest(ports);
    await runMatch(ports, fx.november.header.invoiceId);
    const snap = (await ports.repo.getInvoice(fx.november.header.invoiceId))!;
    expect(snap.lines.find((l) => l.lineNo === 34)!.state).toBe('CLEAN');
    expect(invoiceTotals(snap).disputedCents).toBe(672_000);
  });
});
