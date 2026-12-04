import { describe, expect, it } from 'vitest';
import { releaseId } from '../../src/core/ids';
import { applyLineEvent } from '../../src/core/lineMachine';
import { ERP_COLUMNS, releaseLedger, releaseUndisputed, toErpCsv } from '../../src/core/release';
import { invoiceTotals, lineInvariantHolds } from '../../src/core/totals';
import type { InvoiceSnapshot, LineRecord } from '../../src/core/types';
import { c, makeLineRecord, makeSnapshot } from '../helpers/builders';

const NOW = '2026-12-03T10:00:00.000Z';

/** Minimal RFC 4180 reader for the ERP output (quoted cells, doubled quotes, CRLF rows). */
function readCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' && text[i + 1] === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i++;
    } else cell += ch;
  }
  if (cell !== '' || row.length > 0) rows.push([...row, cell]);
  return rows;
}

/** "1234.50" -> 123450 with string arithmetic only. */
function decimalToCents(s: string): number {
  const m = /^(\d+)\.(\d{2})$/.exec(s);
  if (!m) throw new Error(`not a decimal amount: ${s}`);
  return Number(m[1]) * 100 + Number(m[2]);
}

function amountsOf(csv: string): number[] {
  const [head, ...rows] = readCsv(csv);
  const idx = head!.indexOf('amount');
  return rows.map((r) => decimalToCents(r[idx]!));
}

function line(id: string, lineNo: number, over: Partial<LineRecord> = {}): LineRecord {
  return makeLineRecord({ id, lineNo, ticketKey: `CHK-${lineNo}`, ...over });
}

/** Three clean lines ($960 each), one flagged line partly disputed, one fully disputed, one pending. */
function mixed(): InvoiceSnapshot {
  return makeSnapshot({
    lines: [
      line('a', 1),
      line('b', 2),
      line('c', 3),
      line('d', 4, { state: 'FLAGGED', disputedCents: c(40_000) }),
      line('e', 5, { state: 'FLAGGED', disputedCents: c(96_000) }),
      line('f', 6, { state: 'PENDING' }),
    ],
  });
}

describe('releaseUndisputed', () => {
  it('releases held - disputed on every line that has it, and totals add up', () => {
    const snap = mixed();
    const { lines, release } = releaseUndisputed(snap, 0, NOW);
    expect(release.releasedCents).toBe(3 * 96_000 + 56_000);
    expect(release.lineIds).toEqual(['a', 'b', 'c', 'd']);
    expect(release).toMatchObject({ invoiceId: 'inv-nov', seq: 0, at: NOW });

    const after = { ...snap, lines };
    const t = invoiceTotals(after);
    expect(t.releasedCents).toBe(release.releasedCents);
    expect(t.heldCents).toBe(40_000 + 96_000 + 96_000); // d disputed, e disputed, f pending
    expect(t.releasedCents + t.heldCents + t.creditedCents).toBe(t.invoicedCents);
    for (const l of lines) expect(lineInvariantHolds(l)).toBe(true);
  });

  it('updates lines via RELEASE: clean lines SETTLED, partly disputed line keeps its state', () => {
    const { lines } = releaseUndisputed(mixed(), 0, NOW);
    expect(lines.map((l) => [l.id, l.state])).toEqual([
      ['a', 'SETTLED'],
      ['b', 'SETTLED'],
      ['c', 'SETTLED'],
      ['d', 'FLAGGED'],
      ['e', 'FLAGGED'],
      ['f', 'PENDING'],
    ]);
    const viaEvent = applyLineEvent(mixed().lines[3]!, { type: 'RELEASE' });
    expect(viaEvent.ok && viaEvent.line).toEqual(lines[3]);
  });

  it('leaves lines with nothing to release as the same objects', () => {
    const snap = mixed();
    const { lines } = releaseUndisputed(snap, 0, NOW);
    expect(lines[4]).toBe(snap.lines[4]);
    expect(lines[5]).toBe(snap.lines[5]);
  });

  it('writes one ledger row per released line, paidCents = amount released now', () => {
    const { ledger } = releaseUndisputed(mixed(), 0, NOW);
    expect(ledger).toHaveLength(4);
    expect(ledger.map((e) => [e.lineId, e.paidCents])).toEqual([
      ['a', 96_000],
      ['b', 96_000],
      ['c', 96_000],
      ['d', 56_000],
    ]);
    expect(ledger[0]).toEqual({
      invoiceId: 'inv-nov',
      lineId: 'a',
      ticketKey: 'CHK-1',
      personKey: 'alice',
      periodStart: '2026-11-01',
      periodEnd: '2026-11-30',
      paidCents: 96_000,
    });
  });

  it('a milestone line carries its milestoneId and no person or ticket in the ledger', () => {
    const m = makeLineRecord({ id: 'm', lineNo: 34, kind: 'MILESTONE', milestoneId: 'M1', personKey: undefined, ticketKey: undefined, role: undefined, minutes: undefined, rateCents: undefined, invoicedCents: c(240_000), heldCents: c(240_000) });
    const { ledger } = releaseUndisputed(makeSnapshot({ lines: [m] }), 0, NOW);
    expect(ledger).toEqual([
      { invoiceId: 'inv-nov', lineId: 'm', milestoneId: 'M1', periodStart: '2026-11-01', periodEnd: '2026-11-30', paidCents: 240_000 },
    ]);
  });

  it('Release.id = releaseId(invoiceId, seq); a different seq gives a different id', () => {
    const r0 = releaseUndisputed(mixed(), 0, NOW).release;
    const r1 = releaseUndisputed(mixed(), 1, NOW).release;
    expect(r0.id).toBe(releaseId('inv-nov', 0));
    expect(r1.id).toBe(releaseId('inv-nov', 1));
    expect(r0.id).not.toBe(r1.id);
  });

  it('ledger rows are written once: releasing again right away releases 0 and writes no rows', () => {
    const first = releaseUndisputed(mixed(), 0, NOW);
    const second = releaseUndisputed({ ...mixed(), lines: first.lines }, 1, NOW);
    expect(second.release.releasedCents).toBe(0);
    expect(second.release.lineIds).toEqual([]);
    expect(second.ledger).toEqual([]);
    expect(second.lines).toEqual(first.lines);
  });

  it('a later release pays only what became payable since, one new row for that line', () => {
    const first = releaseUndisputed(mixed(), 0, NOW);
    const conceded = applyLineEvent(first.lines[3]!, { type: 'CONCEDE' });
    if (!conceded.ok) throw new Error(conceded.refusal.message);
    const lines = first.lines.map((l) => (l.id === 'd' ? conceded.line : l));
    const second = releaseUndisputed({ ...mixed(), lines }, 1, '2026-12-04T10:00:00.000Z');
    expect(second.release.releasedCents).toBe(40_000);
    expect(second.ledger.map((e) => [e.lineId, e.paidCents])).toEqual([['d', 40_000]]);
    const d = second.lines[3]!;
    expect(d.state).toBe('SETTLED');
    expect(d.releasedCents).toBe(96_000);
    // ledger total across releases = released on the line
    expect(first.ledger.filter((e) => e.lineId === 'd')[0]!.paidCents + 40_000).toBe(96_000);
  });

  it('an invoice with nothing payable gives a 0-cent release with no lines (D-013)', () => {
    const snap = makeSnapshot({ lines: [line('e', 5, { state: 'FLAGGED', disputedCents: c(96_000) })] });
    const r = releaseUndisputed(snap, 3, NOW);
    expect(r.release).toEqual({ id: releaseId('inv-nov', 3), invoiceId: 'inv-nov', seq: 3, releasedCents: 0, lineIds: [], at: NOW, parts: [] });
    expect(r.ledger).toEqual([]);
  });

  it('does not mutate the snapshot', () => {
    const snap = mixed();
    const copy = structuredClone(snap);
    releaseUndisputed(snap, 0, NOW);
    expect(snap).toEqual(copy);
  });
});

describe('toErpCsv', () => {
  it('has a header row and one row per released line', () => {
    const snap = mixed();
    const { release } = releaseUndisputed(snap, 0, NOW);
    const rows = readCsv(toErpCsv(release, snap));
    expect(rows[0]).toEqual([...ERP_COLUMNS]);
    expect(rows).toHaveLength(1 + release.lineIds.length);
    const lineIdCol = ERP_COLUMNS.indexOf('line_id');
    expect(rows.slice(1).map((r) => r[lineIdCol])).toEqual(release.lineIds);
    expect(rows[1]).toEqual([release.id, 'INV-2026-11', 'vendor-1', '2026-11-01', '2026-11-30', '1', 'a', 'CHK-1', 'alice', '', 'Checkout work', '960.00']);
  });

  it('amounts sum to release.releasedCents', () => {
    const snap = mixed();
    const { release } = releaseUndisputed(snap, 0, NOW);
    const amounts = amountsOf(toErpCsv(release, snap));
    expect(amounts).toEqual([96_000, 96_000, 96_000, 56_000]);
    expect(amounts.reduce((a, b) => a + b, 0)).toBe(release.releasedCents);
  });

  it('a 0-cent release exports only the header', () => {
    const snap = makeSnapshot({ lines: [line('e', 5, { state: 'FLAGGED', disputedCents: c(96_000) })] });
    const { release } = releaseUndisputed(snap, 0, NOW);
    expect(toErpCsv(release, snap)).toBe(ERP_COLUMNS.join(',') + '\r\n');
  });

  it.each(['=SUM(A1:A9)', '+1-555-0100', '-2+3', '@cmd'])('escapes a cell starting with a formula character: %s', (desc) => {
    const snap = makeSnapshot({ lines: [line('a', 1, { description: desc, personKey: '@bob' })] });
    const { release } = releaseUndisputed(snap, 0, NOW);
    const csv = toErpCsv(release, snap);
    const row = readCsv(csv)[1]!;
    expect(row[ERP_COLUMNS.indexOf('description')]).toBe(`'${desc}`);
    expect(row[ERP_COLUMNS.indexOf('person')]).toBe(`'@bob`);
    for (const cell of row) expect(cell).not.toMatch(/^[=+\-@]/);
  });

  it('quotes cells with commas, quotes and newlines so the row count is unchanged', () => {
    const snap = makeSnapshot({ lines: [line('a', 1, { description: 'Fix "cart", then\nrefactor' })] });
    const { release } = releaseUndisputed(snap, 0, NOW);
    const rows = readCsv(toErpCsv(release, snap));
    expect(rows).toHaveLength(2);
    expect(rows[1]![ERP_COLUMNS.indexOf('description')]).toBe('Fix "cart", then\nrefactor');
  });

  // REV-15 supersedes SGR-9's "pass the pre-release snapshot": a release carries its parts, so
  // the post-release snapshot works too; a release without parts still needs the pre-release one.
  it('a release without parts must be exported from the pre-release snapshot; anything else throws', () => {
    const snap = mixed();
    const { release, lines } = releaseUndisputed(snap, 0, NOW);
    const { parts: _p, ...bare } = release;
    expect(amountsOf(toErpCsv(bare, snap))).toEqual([96_000, 96_000, 96_000, 56_000]);
    expect(() => toErpCsv(bare, { ...snap, lines })).toThrow(/does not reproduce/);
    expect(() => toErpCsv({ ...release, invoiceId: 'other' }, snap)).toThrow(/another invoice/);
    expect(() => toErpCsv({ ...release, releasedCents: c(1) }, snap)).toThrow(/does not reproduce/);
    expect(() => toErpCsv({ ...bare, releasedCents: c(1) }, snap)).toThrow(/does not reproduce/);
    expect(() => toErpCsv({ ...release, id: 'forged' }, snap)).toThrow(/does not reproduce/);
  });

  it('refuses a release whose line ids are in a different order than its parts or the snapshot give', () => {
    const snap = makeSnapshot({ lines: [line('a', 1), line('b', 2)] });
    const { release } = releaseUndisputed(snap, 0, NOW);
    expect(release.lineIds).toEqual(['a', 'b']);
    expect(() => toErpCsv({ ...release, lineIds: ['b', 'a'] }, snap)).toThrow(/line ids differ/);
    const { parts: _p, ...bare } = release;
    expect(() => toErpCsv({ ...bare, lineIds: ['b', 'a'] }, snap)).toThrow(/line ids differ/);
  });

  it('refuses parts that name a line missing from the snapshot or carry a non-positive amount', () => {
    const snap = mixed();
    const { release } = releaseUndisputed(snap, 0, NOW);
    const parts = release.parts!;
    expect(() => toErpCsv({ ...release, parts: [{ lineId: 'zz', amountCents: c(96_000) }, ...parts.slice(1)], lineIds: ['zz', ...release.lineIds.slice(1)] }, snap)).toThrow(/not in the snapshot/);
    expect(() => toErpCsv({ ...release, parts: [{ ...parts[0]!, amountCents: c(0) }, ...parts.slice(1)] }, snap)).toThrow(/has amount 0/);
  });
});

describe('interrupted release (REV-15): rebuilt from the stored release and the post-release state', () => {
  it('release.parts lists each released line and its amount, in lineIds order, summing to the total', () => {
    const { release } = releaseUndisputed(mixed(), 0, NOW);
    expect(release.parts).toEqual([
      { lineId: 'a', amountCents: 96_000 },
      { lineId: 'b', amountCents: 96_000 },
      { lineId: 'c', amountCents: 96_000 },
      { lineId: 'd', amountCents: 56_000 },
    ]);
  });

  it('toErpCsv from the post-release snapshot equals the export from the pre-release one', () => {
    const snap = mixed();
    const { release, lines } = releaseUndisputed(snap, 0, NOW);
    expect(toErpCsv(release, { ...snap, lines })).toBe(toErpCsv(release, snap));
  });

  it('releaseLedger rebuilds exactly the ledger rows the release wrote, from either snapshot', () => {
    const snap = mixed();
    const { release, lines, ledger } = releaseUndisputed(snap, 0, NOW);
    expect(releaseLedger(release, snap)).toEqual(ledger);
    expect(releaseLedger(release, { ...snap, lines })).toEqual(ledger);
  });

  it('releaseLedger refuses a release without parts or for another invoice', () => {
    const snap = mixed();
    const { release } = releaseUndisputed(snap, 0, NOW);
    const { parts: _p, ...bare } = release;
    expect(() => releaseLedger(bare, snap)).toThrow(/carries no parts/);
    expect(() => releaseLedger({ ...release, invoiceId: 'other' }, snap)).toThrow(/another invoice/);
  });
});
