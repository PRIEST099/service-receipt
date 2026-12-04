// SHARED.md section 4 unit test: names unique and ordered, one statement each, under 20 DDL per
// release, no AUTO_INCREMENT/AUTO_RANDOM (precision loss in JSON, section 14) and no foreign keys.
import { describe, expect, it } from 'vitest';
import { MAX_DDL_PER_RELEASE, MIGRATIONS } from '../../src/db/migrations';
import { parseCreateTable } from '../fakes/sqlFake';

describe('migrations', () => {
  it('has unique, ordered vNNN_<table> names', () => {
    const names = MIGRATIONS.map((m) => m.name);
    expect(new Set(names).size).toBe(names.length);
    names.forEach((n, i) => expect(n).toMatch(new RegExp(`^v${String(i + 1).padStart(3, '0')}_[a-z_]+$`)));
  });

  it('is one CREATE TABLE IF NOT EXISTS statement per entry, table named as the migration', () => {
    for (const m of MIGRATIONS) {
      expect(m.sql.includes(';')).toBe(false);
      expect(m.sql.startsWith('CREATE TABLE IF NOT EXISTS ')).toBe(true);
      expect(parseCreateTable(m.sql).name).toBe(m.name.replace(/^v\d{3}_/, ''));
    }
  });

  it('stays under the per-release DDL budget', () => {
    expect(MIGRATIONS.length).toBeLessThanOrEqual(MAX_DDL_PER_RELEASE);
  });

  it('uses string ids only: no AUTO_INCREMENT, AUTO_RANDOM, foreign keys or BIGINT keys', () => {
    for (const m of MIGRATIONS) {
      expect(m.sql).not.toMatch(/AUTO_INCREMENT|AUTO_RANDOM|FOREIGN KEY|REFERENCES/i);
      const t = parseCreateTable(m.sql);
      for (const c of t.keys[0]!) expect(t.columns.get(c)!.type, `${t.name}.${c}`).toMatch(/^(VARCHAR|CHAR)$/);
    }
  });

  it('creates every table section 4 lists for the core variant', () => {
    const tables = MIGRATIONS.map((m) => parseCreateTable(m.sql).name).sort();
    expect(tables).toEqual(
      [
        'arrears', 'audit_events', 'contests', 'export_batches', 'fair_pay_items', 'invoice_lines', 'invoice_sources', 'invoices',
        'ledger', 'line_verdicts', 'releases', 'seed_objects', 'sow_milestones', 'sow_rates', 'sow_roster', 'sows', 'vendor_contacts', 'vendors',
      ].sort(),
    );
  });
});
