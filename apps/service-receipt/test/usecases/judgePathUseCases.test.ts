// The whole judge path (ARCHITECTURE.md section 1, steps 3 to 7f) through the M3 use cases on in-memory
// ports: the same figures the core replay gives, now with storage, locks, guarded updates and audit rows.
import { describe, expect, it } from 'vitest';
import { DEMO_TEST_ANCHOR, demoFixture } from '../../src/core/fixtures/demo';
import { invoiceTotals } from '../../src/core/totals';
import { demoInvoiceCsv, seedDemoAppData } from '../../src/seed/appData';
import { ingestInvoice } from '../../src/usecases/ingestInvoice';
import { applyGate, applyLineAction, gateDecision, recheck } from '../../src/usecases/lineActions';
import { releaseUndisputed } from '../../src/usecases/release';
import { runMatch } from '../../src/usecases/runMatch';
import { memoryPorts, type MemoryPorts } from '../fakes/memoryPorts';

const fx = demoFixture(DEMO_TEST_ANCHOR);
const NOV = fx.november.header.invoiceId;
const OCT = fx.october.header.invoiceId;
const buyer = { accountId: 'acc-buyer', type: 'user' as const };
const vendor = { accountId: 'acc-vendor', type: 'simulated' as const };

async function totals(ports: MemoryPorts) {
  const t = invoiceTotals((await ports.repo.getInvoice(NOV))!);
  return [t.releasedCents, t.heldCents, t.disputedCents, t.creditedCents].map((c) => c / 100);
}
async function line(ports: MemoryPorts, n: number) {
  return (await ports.repo.getInvoice(NOV))!.lines.find((l) => l.lineNo === n)!;
}

describe('judge path through the M3 use cases', () => {
  it('reproduces every figure of the event script and leaves an audit trail', async () => {
    const ports = memoryPorts(fx);
    await seedDemoAppData(ports.repo, fx, ['acc-vendor'], '2026-11-30T08:00:00.000Z');
    await ingestInvoice(ports, { issueKey: 'VI-7', reporterAccountId: 'acc-vendor', csv: demoInvoiceCsv(fx), source: 'demo', actor: vendor });

    // Step 3: 30 clean, 4 flagged.
    expect(await runMatch(ports, NOV)).toBe('DONE');
    expect(await totals(ports)).toEqual([0, 86_400, 9_120, 0]);
    ports.setNow('2026-12-01T10:00:00.000Z');

    // Step 4: release undisputed.
    expect(await releaseUndisputed(ports, NOV, buyer)).toMatchObject({ ok: true, releasedCents: 7_728_000 });
    expect(await totals(ports)).toEqual([77_280, 9_120, 9_120, 0]);

    // Step 6: three Sev-1 bugs closed; recheck makes line 34 payable.
    ports.setCounts(fx.countsAfter);
    ports.setNow('2026-12-01T11:00:00.000Z');
    expect(await recheck(ports, NOV, buyer)).toMatchObject({ ok: true, changed: 1 });
    expect((await line(ports, 34)).state).toBe('CLEAN');
    expect(await totals(ports)).toEqual([77_280, 9_120, 6_720, 0]);

    // Step 7a: short-pay refused while the October contest is unanswered.
    const refused = await applyGate(ports, NOV, 'SHORT_PAY', buyer);
    expect(refused).toMatchObject({ ok: false, code: 'BUYER_ARREARS' });
    expect((await gateDecision(ports, NOV, 'SHORT_PAY'))?.allowed).toBe(false);
    const octLine = (await ports.repo.getInvoice(OCT))!.lines.find((l) => l.contest?.state === 'OPEN')!;
    ports.setNow('2026-12-01T12:00:00.000Z');
    expect(await applyLineAction(ports, OCT, octLine.id, { type: 'UPHOLD' }, buyer)).toEqual({ ok: true, changed: 1 });
    expect(await totals(ports)).toEqual([77_280, 9_120, 6_720, 0]);

    // Step 7b: Fair-Pay on line 9, then concede.
    const l9 = await line(ports, 9);
    expect(l9.fairPay.length).toBeGreaterThan(0);
    expect(await applyLineAction(ports, NOV, l9.id, { type: 'CONCEDE' }, buyer)).toEqual({ ok: true, changed: 1 });
    expect(await totals(ports)).toEqual([77_280, 9_120, 5_280, 0]);

    // Step 7c: the vendor contests line 30 and the buyer upholds it.
    ports.setNow('2026-12-01T13:00:00.000Z');
    const l30 = await line(ports, 30);
    expect(await applyLineAction(ports, NOV, l30.id, { type: 'CONTEST' }, vendor, 'The widget work was agreed by email.')).toEqual({ ok: true, changed: 1 });
    expect((await line(ports, 30)).contest).toMatchObject({ state: 'OPEN', openedAt: '2026-12-01T13:00:00.000Z' });
    ports.setNow('2026-12-01T13:30:00.000Z');
    expect(await applyLineAction(ports, NOV, l30.id, { type: 'UPHOLD' }, buyer)).toEqual({ ok: true, changed: 1 });
    expect(await totals(ports)).toEqual([77_280, 9_120, 4_800, 0]);

    // Step 7d: short-pay now allowed: line 17 credited.
    ports.setNow('2026-12-01T14:00:00.000Z');
    expect(await applyGate(ports, NOV, 'SHORT_PAY', buyer)).toEqual({ ok: true, changed: 1 });
    expect((await line(ports, 17)).state).toBe('SETTLED');
    expect(await totals(ports)).toEqual([77_280, 4_320, 0, 4_800]);
    expect(await applyGate(ports, NOV, 'SHORT_PAY', buyer)).toEqual({ ok: true, changed: 0 });

    // Step 7e: release again: lines 34, 9, 30.
    ports.setNow('2026-12-01T16:00:00.000Z');
    expect(await releaseUndisputed(ports, NOV, buyer)).toMatchObject({ ok: true, releasedCents: 432_000 });
    expect(await totals(ports)).toEqual([81_600, 0, 0, 4_800]);

    // Step 7f: close allowed; a repeat is a no-op.
    expect(await applyGate(ports, NOV, 'CLOSE', buyer)).toEqual({ ok: true, changed: 1 });
    expect((await ports.repo.getInvoiceRow(NOV))!.state).toBe('CLOSED');
    expect(await applyGate(ports, NOV, 'CLOSE', buyer)).toEqual({ ok: true, changed: 0 });

    const events = ports.sql.tables.get('audit_events')!.rows.map((r) => String(r['event']));
    for (const e of ['UPHOLD', 'CONCEDE', 'CONTEST', 'SHORT_PAY', 'RECHECK', 'CLOSE', 'RELEASE']) expect(events).toContain(e);
  });

  it('refuses CLOSE while exceptions are open and explains why', async () => {
    const ports = memoryPorts(fx);
    await seedDemoAppData(ports.repo, fx, ['acc-vendor'], '2026-11-30T08:00:00.000Z');
    await ingestInvoice(ports, { issueKey: 'VI-7', reporterAccountId: 'acc-vendor', csv: demoInvoiceCsv(fx), source: 'demo', actor: vendor });
    await runMatch(ports, NOV);
    const r = await applyGate(ports, NOV, 'CLOSE', buyer);
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.message.length).toBeGreaterThan(10);
    expect((await ports.repo.getInvoiceRow(NOV))!.state).toBe('IN_REVIEW');
  });

  it('a refused line event changes nothing and says why', async () => {
    const ports = memoryPorts(fx);
    await seedDemoAppData(ports.repo, fx, ['acc-vendor'], '2026-11-30T08:00:00.000Z');
    await ingestInvoice(ports, { issueKey: 'VI-7', reporterAccountId: 'acc-vendor', csv: demoInvoiceCsv(fx), source: 'demo', actor: vendor });
    await runMatch(ports, NOV);
    const clean = (await ports.repo.getInvoice(NOV))!.lines.find((l) => l.state === 'CLEAN')!;
    const r = await applyLineAction(ports, NOV, clean.id, { type: 'UPHOLD' }, buyer);
    expect(r.ok).toBe(false);
    expect((await ports.repo.getInvoice(NOV))!.lines.find((l) => l.id === clean.id)!.state).toBe('CLEAN');
  });

  it('answers busy when the invoice lock is held', async () => {
    const ports = memoryPorts(fx);
    await seedDemoAppData(ports.repo, fx, ['acc-vendor'], '2026-11-30T08:00:00.000Z');
    ports.locks.set(`lock:invoice:${NOV}`, { owner: 'someone', expiresAt: Date.parse('2099-01-01T00:00:00Z') });
    expect(await applyGate(ports, NOV, 'CLOSE', buyer)).toMatchObject({ ok: false, code: 'BUSY' });
  });
});
