// Repo round trip on the SQL fake (ARCHITECTURE.md section 3, adapters row): what goes in comes
// back as the same core objects, ids stay strings, writes are idempotent, guards hold.
import { describe, expect, it } from 'vitest';
import { demoFixture, DEMO_TEST_ANCHOR } from '../../src/core/fixtures/demo';
import { pendingLine } from '../../src/core/lineMachine';
import { cents } from '../../src/core/money';
import { contestId, createRepo, ledgerId } from '../../src/db/repo';
import type { InvoiceRow } from '../../src/ports';
import { seedDemoAppData } from '../../src/seed/appData';
import { SqlFake } from '../fakes/sqlFake';

const fx = demoFixture(DEMO_TEST_ANCHOR);
const NOW = '2026-12-01T08:00:00.000Z';

function novemberRow(): InvoiceRow {
  return {
    header: fx.november.header,
    state: 'RECEIVED',
    sowId: fx.sow.id,
    issueKey: 'VI-1',
    source: 'panel',
    csvSha256: 'a'.repeat(64),
    matchSeq: 0,
    linesTotal: 34,
    linesDone: 0,
    createdBy: 'acc-1',
    matchedAt: null,
    closedAt: null,
    demo: true,
  };
}

for (const opts of [{}, { bigintAsString: true, dateWithTime: true }]) {
  describe(`repo over the SQL fake ${JSON.stringify(opts)}`, () => {
    it('round-trips the demo vendor, contacts and SOW (rates, roster with aliases, milestone)', async () => {
      const repo = createRepo(new SqlFake(opts).port());
      await seedDemoAppData(repo, fx, ['acc-1'], NOW);
      expect(await repo.vendorForContact('acc-1')).toEqual({ id: fx.vendorId, name: fx.vendorName, demo: true });
      expect(await repo.vendorForContact('acc-2')).toBeNull();
      const sow = await repo.activeSow(fx.vendorId, fx.november.header.periodEnd);
      expect(sow).not.toBeNull();
      expect({ ...sow!.sow, rates: { ...sow!.sow.rates } }).toEqual({
        ...fx.sow,
        rates: { ...fx.sow.rates },
        roster: [...fx.sow.roster].sort((a, b) => (a.personKey < b.personKey ? -1 : 1)),
      });
      expect(sow!.people.find((p) => p.personKey === 'leo')).toEqual({ personKey: 'leo', displayName: 'Leo Martin', alias: 'bl-leo' });
      expect(await repo.activeSow(fx.vendorId, '2020-01-01')).toBeNull();
    });

    it('round-trips the October snapshot exactly (lines, verdicts, contest) and its ledger', async () => {
      const repo = createRepo(new SqlFake(opts).port());
      await seedDemoAppData(repo, fx, ['acc-1'], NOW);
      const oct = await repo.getInvoice(fx.october.header.invoiceId);
      expect(oct).toEqual(fx.october);
      const ledger = await repo.ledgerForVendor(fx.vendorId);
      expect(ledger.sort((a, b) => (a.lineId < b.lineId ? -1 : 1))).toEqual([...fx.ledger].sort((a, b) => (a.lineId < b.lineId ? -1 : 1)));
      const vendorInvoices = await repo.listVendorInvoices(fx.vendorId);
      expect(vendorInvoices.map((s) => s.header.invoiceId)).toEqual([fx.october.header.invoiceId]);
    });

    it('stores an invoice row, pending lines and the source, and finds it by issue', async () => {
      const repo = createRepo(new SqlFake(opts).port());
      const row = novemberRow();
      await repo.replaceLines(row.header.invoiceId, fx.november.lines.map(pendingLine));
      await repo.saveSource(row.header.invoiceId, 'csv text', [{ row: 3, reason: 'HOURS', raw: 'x' }]);
      await repo.saveInvoiceRow(row);
      expect(await repo.getInvoiceRow(row.header.invoiceId)).toEqual(row);
      expect(await repo.invoiceForIssue('VI-1')).toEqual(row);
      expect(await repo.invoiceForIssue('VI-2')).toBeNull();
      const snap = await repo.getInvoice(row.header.invoiceId);
      expect(snap!.lines).toEqual(fx.november.lines.map(pendingLine));
      expect(await repo.getSource(row.header.invoiceId)).toEqual({ csv: 'csv text', skipped: [{ row: 3, reason: 'HOURS', raw: 'x' }] });
    });

    it('guards state changes and line updates with the previous values', async () => {
      const repo = createRepo(new SqlFake(opts).port());
      const row = novemberRow();
      const lines = fx.november.lines.map(pendingLine);
      await repo.replaceLines(row.header.invoiceId, lines);
      await repo.saveInvoiceRow(row);
      expect(await repo.setInvoiceState(row.header.invoiceId, 'RECEIVED', 'MATCHING', { matchSeq: 1, linesDone: 0 })).toBe(true);
      expect(await repo.setInvoiceState(row.header.invoiceId, 'RECEIVED', 'MATCHING')).toBe(false);
      const l = lines[0]!;
      const next = { ...l, state: 'CLEAN' as const };
      expect(await repo.updateLine(row.header.invoiceId, next, { state: 'PENDING', heldCents: l.heldCents })).toBe(true);
      expect(await repo.updateLine(row.header.invoiceId, next, { state: 'PENDING', heldCents: l.heldCents })).toBe(false);
      expect((await repo.getInvoiceRow(row.header.invoiceId))!.matchSeq).toBe(1);
    });

    it('replaces verdicts and Fair-Pay items per line, and orders them by rule and kind', async () => {
      const repo = createRepo(new SqlFake(opts).port());
      const id = fx.november.header.invoiceId;
      const line = fx.november.lines[8]!;
      await repo.replaceLines(id, [pendingLine(line)]);
      await repo.saveInvoiceRow(novemberRow());
      const v = (rule: 'NO_FOOTPRINT' | 'BILLED_TWICE') => ({ rule, status: 'PARTIAL' as const, atIssueCents: cents(5), message: rule, evidence: [{ type: 'ticket' as const, ref: 'CHK-109', label: 'x' }] });
      await repo.saveVerdicts(id, line.id, [v('NO_FOOTPRINT'), v('BILLED_TWICE')], 1);
      await repo.saveVerdicts(id, line.id, [v('NO_FOOTPRINT'), v('BILLED_TWICE')], 2);
      const items = [
        { id: 'f2', kind: 'REOPENED_IN_PERIOD' as const, source: 'jira' as const, summary: 's', evidence: [{ type: 'ticket' as const, ref: 'CHK-109', label: 'l' }], state: 'OPEN' as const },
        { id: 'f1', kind: 'COMMENTED_ON_SIBLING' as const, source: 'jira' as const, summary: 's', evidence: [{ type: 'ticket' as const, ref: 'CHK-111', label: 'l' }], state: 'DISMISSED' as const },
      ];
      await repo.saveFairPay(id, line.id, items);
      const got = (await repo.getInvoice(id))!.lines[0]!;
      expect(got.verdicts.map((x) => x.rule)).toEqual(['BILLED_TWICE', 'NO_FOOTPRINT']);
      expect(got.fairPay.map((x) => x.id)).toEqual(['f1', 'f2']);
      expect(got.fairPay[0]!.state).toBe('DISMISSED');
    });

    it('writes ledger rows and releases idempotently, and finds a PENDING release with its guards', async () => {
      const sql = new SqlFake(opts);
      const repo = createRepo(sql.port());
      await repo.insertLedger(fx.vendorId, 'rel-1', fx.ledger, NOW, true);
      await repo.insertLedger(fx.vendorId, 'rel-1', fx.ledger, NOW, true);
      expect(sql.count('ledger')).toBe(fx.ledger.length);
      expect(ledgerId('a', 'b')).not.toBe(ledgerId('b', 'a'));
      const release = { id: 'r1', invoiceId: 'inv1', seq: 0, releasedCents: cents(300), lineIds: ['l1'], at: NOW, parts: [{ lineId: 'l1', amountCents: cents(300) }] };
      const stored = { release, state: 'PENDING' as const, actor: 'acc-1', guards: [{ lineId: 'l1', fromState: 'CLEAN' as const, fromHeld: 300 }] };
      await repo.insertRelease(stored);
      await repo.insertRelease(stored);
      expect(await repo.countReleases('inv1')).toBe(1);
      expect(await repo.pendingRelease('inv1')).toEqual(stored);
      await repo.markReleaseDone('r1');
      expect(await repo.pendingRelease('inv1')).toBeNull();
    });

    it('keys contests by line and writes audit rows once', async () => {
      const sql = new SqlFake(opts);
      const repo = createRepo(sql.port());
      expect(contestId('l1')).toMatch(/^[0-9a-f]{20}$/);
      const e = { id: 'e1', at: NOW, actor: 'acc', actorType: 'user' as const, invoiceId: 'i', event: 'X', detail: { a: 1 } };
      await repo.appendAudit(e);
      await repo.appendAudit(e);
      expect(sql.count('audit_events')).toBe(1);
    });
  });
}

describe('SQL fake strictness (it would catch a repo drifting from the schema)', () => {
  it('refuses unknown columns, ISO instants in DATETIME, NULL in NOT NULL, literals and two statements', () => {
    const sql = new SqlFake();
    expect(() => sql.run('SELECT nope FROM vendors')).toThrow(/no column/);
    expect(() => sql.run('INSERT INTO vendors (id, name, demo, created_at) VALUES (?, ?, ?, ?)', ['v', 'n', 0, '2026-12-01T00:00:00.000Z'])).toThrow(/DATETIME/);
    expect(() => sql.run('INSERT INTO vendors (id, name, demo, created_at) VALUES (?, ?, ?, ?)', ['v', null, 0, '2026-12-01 00:00:00.000'])).toThrow(/NOT NULL/);
    expect(() => sql.run("SELECT id FROM vendors WHERE id = 'x'")).toThrow(/literals/);
    expect(() => sql.run('SELECT id FROM vendors; SELECT id FROM vendors')).toThrow(/one statement/);
  });
});
