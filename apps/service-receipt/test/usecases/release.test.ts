// DECISIONS.md REV-17: the two release tests that must not be skipped, on in-memory ports.
// (1) A release interrupted between the line update and the ledger write is finished by the next
// call, with the ledger rows written exactly once. (2) Two actors releasing at once release once.
import { describe, expect, it } from 'vitest';
import { DEMO_TEST_ANCHOR, demoFixture } from '../../src/core/fixtures/demo';
import { invoiceTotals } from '../../src/core/totals';
import type { RepoPort } from '../../src/ports';
import { demoInvoiceCsv, seedDemoAppData } from '../../src/seed/appData';
import { ingestInvoice } from '../../src/usecases/ingestInvoice';
import { releaseUndisputed } from '../../src/usecases/release';
import { runMatch } from '../../src/usecases/runMatch';
import { memoryPorts, type MemoryPorts } from '../fakes/memoryPorts';

const fx = demoFixture(DEMO_TEST_ANCHOR);
const ID = fx.november.header.invoiceId;
const buyer = { accountId: 'acc-buyer', type: 'user' as const };

async function matched(repo?: (r: RepoPort) => RepoPort): Promise<MemoryPorts> {
  const ports = memoryPorts(fx, repo ? { repo } : {});
  await seedDemoAppData(ports.repo, fx, ['acc-vendor'], '2026-11-30T08:00:00.000Z');
  await ingestInvoice(ports, { issueKey: 'VI-7', reporterAccountId: 'acc-vendor', csv: demoInvoiceCsv(fx), source: 'panel', actor: buyer });
  expect(await runMatch(ports, ID)).toBe('DONE');
  ports.setNow('2026-12-01T10:00:00.000Z');
  return ports;
}

const novemberLedger = async (ports: MemoryPorts) => (await ports.repo.ledgerForVendor(fx.vendorId)).filter((e) => e.invoiceId === ID);

describe('releaseUndisputed use case', () => {
  it('releases the $77,280 of judge-path step 4 and writes one ledger row per released line', async () => {
    const ports = await matched();
    const r = await releaseUndisputed(ports, ID, buyer);
    expect(r).toMatchObject({ ok: true, releasedCents: 7_728_000, finishedPending: false });
    const t = invoiceTotals((await ports.repo.getInvoice(ID))!);
    expect([t.releasedCents, t.heldCents, t.disputedCents]).toEqual([7_728_000, 912_000, 912_000]);
    expect(await novemberLedger(ports)).toHaveLength(30);
    expect(await ports.repo.pendingRelease(ID)).toBeNull();
    expect(await releaseUndisputed(ports, ID, buyer)).toMatchObject({ ok: false, code: 'NOTHING_TO_RELEASE' });
  });

  it('finishes a release interrupted between the line updates and the ledger write', async () => {
    let failLedger = true;
    const ports = await matched((r) => ({
      ...r,
      async insertLedger(...args) {
        if (failLedger && args[0] === fx.vendorId && args[1] !== undefined && args[2].some((e) => e.invoiceId === ID)) throw new Error('function timed out');
        return r.insertLedger(...args);
      },
    }));
    await expect(releaseUndisputed(ports, ID, buyer)).rejects.toThrow('function timed out');
    // Lines moved, ledger not written, release still PENDING.
    expect(invoiceTotals((await ports.repo.getInvoice(ID))!).releasedCents).toBe(7_728_000);
    expect(await novemberLedger(ports)).toHaveLength(0);
    expect(await ports.repo.pendingRelease(ID)).not.toBeNull();
    failLedger = false;
    const r = await releaseUndisputed(ports, ID, buyer);
    expect(r).toMatchObject({ ok: true, releasedCents: 7_728_000, finishedPending: true });
    const ledger = await novemberLedger(ports);
    expect(ledger).toHaveLength(30);
    expect(ledger.reduce((s, e) => s + e.paidCents, 0)).toBe(7_728_000);
    expect(invoiceTotals((await ports.repo.getInvoice(ID))!).releasedCents).toBe(7_728_000); // not paid twice
    expect(await ports.repo.countReleases(ID)).toBe(1);
  });

  it('finishes a release interrupted after only some line updates', async () => {
    let updates = 0;
    let crash = true;
    const ports = await matched((r) => ({
      ...r,
      async updateLine(...args) {
        if (crash && (await r.pendingRelease(ID)) && ++updates === 11) throw new Error('function timed out');
        return r.updateLine(...args);
      },
    }));
    await expect(releaseUndisputed(ports, ID, buyer)).rejects.toThrow('function timed out');
    expect(invoiceTotals((await ports.repo.getInvoice(ID))!).releasedCents).toBeLessThan(7_728_000);
    crash = false;
    expect(await releaseUndisputed(ports, ID, buyer)).toMatchObject({ ok: true, releasedCents: 7_728_000, finishedPending: true });
    const t = invoiceTotals((await ports.repo.getInvoice(ID))!);
    expect([t.releasedCents, t.heldCents]).toEqual([7_728_000, 912_000]);
    expect(await novemberLedger(ports)).toHaveLength(30);
  });

  it('two actors releasing at once release the money once', async () => {
    const ports = await matched();
    const [a, b] = await Promise.all([
      releaseUndisputed(ports, ID, { accountId: 'acc-a', type: 'user' }),
      releaseUndisputed(ports, ID, { accountId: 'acc-b', type: 'user' }),
    ]);
    const outcomes = [a, b].map((x) => (x.ok ? 'ok' : x.code)).sort();
    expect(outcomes).toEqual(['BUSY', 'ok']);
    expect(invoiceTotals((await ports.repo.getInvoice(ID))!).releasedCents).toBe(7_728_000);
    expect(await novemberLedger(ports)).toHaveLength(30);
    expect(await ports.repo.countReleases(ID)).toBe(1);
  });

  it('is refused before matching has finished (RELEASE needs IN_REVIEW)', async () => {
    const ports = memoryPorts(fx);
    await seedDemoAppData(ports.repo, fx, ['acc-vendor'], '2026-11-30T08:00:00.000Z');
    await ingestInvoice(ports, { issueKey: 'VI-7', reporterAccountId: 'acc-vendor', csv: demoInvoiceCsv(fx), source: 'panel', actor: buyer });
    expect(await releaseUndisputed(ports, ID, buyer)).toMatchObject({ ok: false, code: 'GATE_REFUSED' });
  });
});
