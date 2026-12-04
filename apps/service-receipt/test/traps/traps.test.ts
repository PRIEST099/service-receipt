// Trap suite T01..T20 (ARCHITECTURE.md section 3 test matrix). Each trap is a CSV in the
// template format plus its entry in expected.json and its RuleContext in context.ts. The test
// goes through the public API only: parseInvoiceCsv with a fixed vendorId and submittedAt, then
// matchInvoice, and asserts the skipped rows and every line's status, non-SUPPORTED rule set and
// disputed cents exactly. An entry whose `expect` is still null fails.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CSV_COLUMNS, MAX_BYTES, MAX_LINES, matchInvoice, parseInvoiceCsv } from '../../src/core/index';
import type { LineResult, ParseCsvResult, RuleId, SkipReason, VerdictStatus } from '../../src/core/types';
import { ALL_RULES, c } from '../helpers/builders';
import { TRAP_SETUPS, TRAP_VENDOR_ID, t18Row, type TrapRuleContext } from './context';
import expectedJson from './expected.json' with { type: 'json' };
import { TRAP_TITLES, type TrapExpectation } from './traps';

const TRAPS = expectedJson as unknown as readonly TrapExpectation[];

const STATUSES: readonly VerdictStatus[] = ['SUPPORTED', 'PARTIAL', 'UNSUPPORTED'];
const SKIP_REASONS: readonly SkipReason[] = [
  'EMPTY', 'COLUMNS', 'HOURS', 'RATE', 'AMOUNT', 'TICKET_KEY', 'NEGATIVE', 'FORMULA', 'DUPLICATE', 'OVER_LIMIT',
];

/** The filled expectation, or a failure naming the trap: a null entry must never pass. */
function requireExpect(t: TrapExpectation): NonNullable<TrapExpectation['expect']> {
  if (t.expect === null) throw new Error(`trap ${t.id} (${t.title}) has no expectation: expected.json still says null`);
  return t.expect;
}

function readTrapCsv(name: string): string {
  return readFileSync(new URL(`./${name}`, import.meta.url), 'utf8');
}

function setupOf(id: string) {
  const s = TRAP_SETUPS[id];
  if (!s) throw new Error(`trap ${id} has no context in context.ts`);
  return s;
}

function parseTrap(text: string, submittedAt: string): ParseCsvResult {
  return parseInvoiceCsv(text, { maxLines: MAX_LINES, maxBytes: MAX_BYTES, vendorId: TRAP_VENDOR_ID, submittedAt });
}

/** Parse and match one trap through the public API. */
function runTrap(t: TrapExpectation, mutateCtx?: (ctx: TrapRuleContext) => TrapRuleContext) {
  const s = setupOf(t.id);
  const text = readTrapCsv(t.csv);
  const parsed = parseTrap(text, s.submittedAt);
  if (parsed.header === null) throw new Error(`trap ${t.id}: file refused: ${JSON.stringify(parsed.warnings)}`);
  const base = s.build(parsed.header, parsed.lines);
  const ctx = mutateCtx ? mutateCtx(base) : base;
  const results = matchInvoice(parsed.lines, ctx);
  return { text, parsed, header: parsed.header, ctx, results };
}

/** Rules with a non-SUPPORTED verdict, sorted. */
function objecting(r: LineResult): RuleId[] {
  return r.verdicts.filter((v) => v.status !== 'SUPPORTED').map((v) => v.rule).sort();
}

function resultFor(run: ReturnType<typeof runTrap>, lineNo: number): LineResult {
  const line = run.parsed.lines.find((l) => l.lineNo === lineNo);
  const r = line && run.results.find((x) => x.lineId === line.id);
  if (!r) throw new Error(`no result for line ${lineNo}`);
  return r;
}

describe('trap suite bookkeeping', () => {
  it('expected.json keeps the 20 frozen ids, titles and CSV names, in order', () => {
    expect(TRAPS.map((t) => [t.id, t.title])).toEqual(TRAP_TITLES.map(([id, title]) => [id, title]));
    expect(TRAPS.map((t) => t.csv)).toEqual(TRAP_TITLES.map(([id]) => `${id}.csv`));
  });

  it('every trap has a context and a filled expectation with known statuses, rules and skip reasons', () => {
    for (const t of TRAPS) {
      expect(TRAP_SETUPS[t.id], t.id).toBeDefined();
      const e = requireExpect(t);
      for (const s of e.skipped) expect(SKIP_REASONS, t.id).toContain(s.reason);
      for (const l of e.lines) {
        expect(STATUSES, `${t.id} line ${l.lineNo}`).toContain(l.status);
        for (const r of l.rules) expect(ALL_RULES, `${t.id} line ${l.lineNo}`).toContain(r);
        // A line is clean exactly when no rule objects; a clean line disputes nothing.
        expect(l.status === 'SUPPORTED', `${t.id} line ${l.lineNo}`).toBe(l.rules.length === 0);
        if (l.status === 'SUPPORTED') expect(l.disputedCents, `${t.id} line ${l.lineNo}`).toBe(0);
        expect(Number.isSafeInteger(l.disputedCents) && l.disputedCents >= 0).toBe(true);
      }
    }
  });

  it('a null expectation fails instead of passing', () => {
    const empty: TrapExpectation = { id: 'T99', title: 'unfilled', csv: 'T99.csv', expect: null };
    expect(() => requireExpect(empty)).toThrow(/T99.*null/);
  });

  it('every trap file uses the template header and has no data row the test does not account for', () => {
    for (const t of TRAPS) {
      const text = readTrapCsv(t.csv);
      const rows = text.split('\n').filter((r) => r !== '');
      expect(rows[0], t.id).toBe(CSV_COLUMNS.join(','));
      const e = requireExpect(t);
      expect(rows.length - 1, `${t.id}: data rows = lines + skipped`).toBe(e.lines.length + e.skipped.length);
    }
  });
});

describe.each(TRAPS.map((t) => [t.id, t.title, t] as const))('%s %s', (id, _title, trap) => {
  it('parses with the fixed vendor and submit instant, skipping exactly the expected rows', () => {
    const e = requireExpect(trap);
    const run = runTrap(trap);
    expect(run.header.vendorId).toBe(TRAP_VENDOR_ID);
    expect(run.header.submittedAt).toBe(setupOf(id).submittedAt);
    expect(run.header.periodStart).toBe('2026-11-01');
    expect(run.header.periodEnd).toBe('2026-11-30');
    expect(run.parsed.warnings.filter((w) => w.code !== 'ROWS_SKIPPED')).toEqual([]);
    expect(run.parsed.skipped.map((s) => ({ row: s.row, reason: s.reason }))).toEqual(e.skipped);
    // Each skip points at its own source line (row 1 is the column header).
    const fileRows = run.text.split('\n');
    for (const s of run.parsed.skipped) expect(s.raw).toBe(fileRows[s.row - 1]);
    expect(run.parsed.lines.map((l) => l.lineNo)).toEqual(e.lines.map((l) => l.lineNo));
    expect(new Set(run.parsed.lines.map((l) => l.id)).size).toBe(run.parsed.lines.length);
  });

  it('matches every line to the expected status, objecting rules and disputed cents', () => {
    const e = requireExpect(trap);
    const run = runTrap(trap);
    expect(run.results.map((r) => r.lineId)).toEqual(run.parsed.lines.map((l) => l.id));
    const actual = run.parsed.lines.map((l, i) => {
      const r = run.results[i]!;
      return { lineNo: l.lineNo, status: r.status, rules: objecting(r), disputedCents: r.disputedCents as number };
    });
    const wanted = e.lines.map((l) => ({ ...l, rules: [...l.rules].sort() }));
    expect(actual).toEqual(wanted);
  });
});

describe('trap details beyond the table', () => {
  const trap = (id: string): TrapExpectation => {
    const t = TRAPS.find((x) => x.id === id);
    if (!t) throw new Error(`no trap ${id}`);
    return t;
  };

  it('T03: both overlapping lines cite the prior ledger line they overlap', () => {
    const run = runTrap(trap('T03'));
    const refs = (n: number) => resultFor(run, n).verdicts.find((v) => v.rule === 'BILLED_TWICE')!.evidence.map((x) => x.ref);
    expect(refs(1)).toContain('prior-1');
    expect(refs(2)).toContain('prior-2');
    expect(refs(1)).not.toContain('prior-2');
  });

  it('T04: one cent over the card is disputed as the 8-cent difference on 8 hours, not the whole line', () => {
    const run = runTrap(trap('T04'));
    const line2 = run.parsed.lines.find((l) => l.lineNo === 2)!;
    expect(line2.rateCents).toBe(12_001);
    expect(line2.invoicedCents).toBe(96_008);
    expect(resultFor(run, 2).verdicts.find((v) => v.rule === 'RATE_DRIFT')?.atIssueCents).toBe(8);
  });

  it('T08: one cent less of cap turns line 2 into a 1-cent CAP_OVERRUN', () => {
    const t = trap('T08');
    const run = runTrap(t, (ctx) => ({ ...ctx, sow: { ...ctx.sow, capCents: c(ctx.sow.capCents - 1) } }));
    const r1 = resultFor(run, 1);
    const r2 = resultFor(run, 2);
    expect(objecting(r1)).toEqual([]);
    expect(objecting(r2)).toEqual(['CAP_OVERRUN']);
    expect(r2.status).toBe('PARTIAL');
    expect(r2.disputedCents).toBe(1);
  });

  it('T09: moving the submit instant one second later makes the late worklog on time', () => {
    const t = trap('T09');
    const run = runTrap(t, (ctx) => ({ ...ctx, invoice: { ...ctx.invoice, submittedAt: '2026-12-01T09:00:01.000Z' } }));
    expect(run.results.map((r) => r.status)).toEqual(['SUPPORTED', 'SUPPORTED']);
  });

  it('T11: the zero-hour line is a real $0 line, not skipped', () => {
    const run = runTrap(trap('T11'));
    const line1 = run.parsed.lines.find((l) => l.lineNo === 1)!;
    expect(line1.minutes).toBe(0);
    expect(line1.invoicedCents).toBe(0);
  });

  it('T13: ticket keys are upper-cased before matching', () => {
    const run = runTrap(trap('T13'));
    expect(run.parsed.lines.map((l) => l.ticketKey)).toEqual(['CHK-1', 'CHK-2', 'CHK-3']);
  });

  it('T14: identical content under a new line number keeps its own id and cites line 1', () => {
    const run = runTrap(trap('T14'));
    const [l1, , l3] = run.parsed.lines;
    expect(l3!.personKey).toBe(l1!.personKey);
    expect(l3!.ticketKey).toBe(l1!.ticketKey);
    expect(l3!.id).not.toBe(l1!.id);
    const refs = resultFor(run, 3).verdicts.find((v) => v.rule === 'BILLED_TWICE')!.evidence.map((x) => x.ref);
    expect(refs).toContain(l1!.id);
  });

  it('T16: the repeated milestone is billed twice even though its acceptance passes', () => {
    const run = runTrap(trap('T16'));
    const accept = resultFor(run, 3).verdicts.find((v) => v.rule === 'ACCEPTANCE_NOT_MET');
    expect(accept?.status).toBe('SUPPORTED');
  });

  it('T18: a 201st row is the only OVER_LIMIT skip', () => {
    const t = trap('T18');
    const text = readTrapCsv(t.csv);
    const r = t18Row(201);
    const extra = ['INV-T18', TRAP_VENDOR_ID, '2026-11-01', '2026-11-30', '201', 'TM', r.person, r.role, r.ticket, '1', r.rate, r.amount, '', 'Line 201'].join(',');
    const parsed = parseTrap(`${text}${extra}\n`, setupOf('T18').submittedAt);
    expect(parsed.lines).toHaveLength(200);
    expect(parsed.skipped.map((s) => ({ row: s.row, reason: s.reason }))).toEqual([{ row: 202, reason: 'OVER_LIMIT' }]);
  });

  it('T18: the generated context matches the file row for row', () => {
    const run = runTrap(trap('T18'));
    run.parsed.lines.forEach((l, i) => {
      const r = t18Row(i + 1);
      expect([l.personKey, l.role, l.ticketKey]).toEqual([r.person, r.role, r.ticket]);
    });
  });

  it('T19: dollar signs and thousands commas parse to integer cents', () => {
    const run = runTrap(trap('T19'));
    const byNo = new Map(run.parsed.lines.map((l) => [l.lineNo, l]));
    expect(byNo.get(1)?.rateCents).toBe(12_000);
    expect(byNo.get(1)?.invoicedCents).toBe(192_000);
    expect(byNo.get(2)?.invoicedCents).toBe(240_000);
    expect(byNo.get(4)?.rateCents).toBe(9_000);
    expect(byNo.get(4)?.invoicedCents).toBe(36_000);
  });

  it('T20: the paid line cites the original invoice; the same ledger row under another invoice id would flag line 3', () => {
    const t = trap('T20');
    const run = runTrap(t);
    const refs = resultFor(run, 2).verdicts.find((v) => v.rule === 'BILLED_TWICE')!.evidence.map((x) => x.ref);
    expect(refs).toContain('orig-1');
    const foreign = runTrap(t, (ctx) => ({
      ...ctx,
      ledger: ctx.ledger.map((row) => (row.invoiceId === ctx.invoice.invoiceId ? { ...row, invoiceId: 'inv-t20-other' } : row)),
    }));
    expect(objecting(resultFor(foreign, 3))).toEqual(['BILLED_TWICE']);
  });
});
