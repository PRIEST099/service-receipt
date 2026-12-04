// core/receipt: three render formats agree on totals; summaryMd stays under 8,000 characters.
import { describe, expect, it } from 'vitest';
import { formatCents } from '../../src/core/money';
import { renderReceipt, summaryMd, SUMMARY_MAX_FLAGGED, SUMMARY_MD_MAX, TOTAL_LABELS, type AdfDoc, type AdfNode } from '../../src/core/receipt';
import { invoiceTotals } from '../../src/core/totals';
import type { InvoiceSnapshot, LineRecord, LineState, Verdict } from '../../src/core/types';
import { c, makeHeader, makeLineRecord, makeSnapshot } from '../helpers/builders';

const STATES: LineState[] = ['PENDING', 'CLEAN', 'FLAGGED', 'CONTESTED', 'REJECTED', 'SETTLED'];

function verdict(over: Partial<Verdict> = {}): Verdict {
  return { rule: 'NO_FOOTPRINT', status: 'PARTIAL', atIssueCents: c(96_000), message: 'Ask the vendor', evidence: [], ...over };
}

/** A snapshot whose lines exercise every state and every bucket, invariants intact. */
function mixedSnapshot(n: number, description = (i: number) => `Work item ${i}`): InvoiceSnapshot {
  const lines: LineRecord[] = [];
  for (let i = 1; i <= n; i++) {
    const state = STATES[i % STATES.length]!;
    const invoiced = 10_000 + i * 137;
    const credited = state === 'SETTLED' && i % 4 === 0 ? 2_000 : 0;
    const released = state === 'SETTLED' ? invoiced - credited : state === 'CLEAN' ? 3_000 : 0;
    const held = invoiced - released - credited;
    const disputed = state === 'FLAGGED' || state === 'CONTESTED' || state === 'REJECTED' ? Math.min(held, 5_000 + i) : 0;
    lines.push(
      makeLineRecord({
        id: `line-${i}`,
        lineNo: i,
        ticketKey: `CHK-${i}`,
        minutes: 60 + i,
        invoicedCents: c(invoiced),
        releasedCents: c(released),
        heldCents: c(held),
        disputedCents: c(disputed),
        creditedCents: c(credited),
        state,
        description: description(i),
        verdicts: disputed > 0 ? [verdict({ atIssueCents: c(disputed) }), verdict({ rule: 'RATE_DRIFT', status: 'SUPPORTED' })] : [],
      }),
    );
  }
  return makeSnapshot({ lines });
}

/** Totals as each format states them: label -> formatted amount. */
function markdownTotals(md: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const label of TOTAL_LABELS) {
    const m = new RegExp(`^\\| ${label} \\| (\\S+) \\|$`, 'm').exec(md);
    if (m) out[label] = m[1]!;
  }
  return out;
}

function textTotals(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const label of TOTAL_LABELS) {
    const m = new RegExp(`^${label}\\s+(\\S+)$`, 'm').exec(text);
    if (m) out[label] = m[1]!;
  }
  return out;
}

function cellText(cell: AdfNode): string {
  return (cell.content ?? []).flatMap((p) => p.content ?? []).map((t) => t.text ?? '').join('');
}

function adfTables(doc: AdfDoc): string[][][] {
  return doc.content.filter((n) => n.type === 'table').map((t) => (t.content ?? []).map((row) => (row.content ?? []).map(cellText)));
}

function adfTotals(doc: AdfDoc): Record<string, string> {
  const [totals] = adfTables(doc);
  return Object.fromEntries(totals!.slice(1).map(([label, value]) => [label!, value!]));
}

function expectedTotals(snap: InvoiceSnapshot): Record<string, string> {
  const t = invoiceTotals(snap);
  return {
    Invoiced: formatCents(t.invoicedCents),
    Released: formatCents(t.releasedCents),
    Held: formatCents(t.heldCents),
    Disputed: formatCents(t.disputedCents),
    Credited: formatCents(t.creditedCents),
  };
}

/** Every text node in an ADF tree. */
function adfTextNodes(n: AdfNode | AdfDoc): AdfNode[] {
  const own = 'text' in n && n.type === 'text' ? [n as AdfNode] : [];
  return [...own, ...(n.content ?? []).flatMap((child) => adfTextNodes(child))];
}

describe('core/receipt: renderReceipt', () => {
  it.each([1, 7, 34, 200])('markdown, ADF and text state the same five totals (%i lines)', (n) => {
    const snap = mixedSnapshot(n);
    const want = expectedTotals(snap);
    const md = renderReceipt(snap, 'markdown') as string;
    const text = renderReceipt(snap, 'text') as string;
    const adf = renderReceipt(snap, 'adf') as AdfDoc;
    expect(markdownTotals(md)).toEqual(want);
    expect(textTotals(text)).toEqual(want);
    expect(adfTotals(adf)).toEqual(want);
  });

  it('the totals are real sums of the line buckets, not echoes of one value', () => {
    const snap = makeSnapshot({
      lines: [
        makeLineRecord({ id: 'a', lineNo: 1, invoicedCents: c(100_000), releasedCents: c(60_000), heldCents: c(30_000), disputedCents: c(10_000), creditedCents: c(10_000), state: 'CLEAN' }),
        makeLineRecord({ id: 'b', lineNo: 2, invoicedCents: c(50_050), releasedCents: c(0), heldCents: c(50_050), disputedCents: c(50_050), creditedCents: c(0), state: 'FLAGGED' }),
      ],
    });
    const md = renderReceipt(snap, 'markdown') as string;
    expect(markdownTotals(md)).toEqual({ Invoiced: '$1,500.50', Released: '$600.00', Held: '$800.50', Disputed: '$600.50', Credited: '$100.00' });
  });

  it('lists every line, in lineNo order, in all three formats', () => {
    const base = mixedSnapshot(12);
    const snap = { ...base, lines: [...base.lines].reverse() };
    const md = renderReceipt(snap, 'markdown') as string;
    const mdRows = md.split('\n').filter((l) => /^\| \d+ \|/.test(l)).map((l) => Number(/^\| (\d+) \|/.exec(l)![1]));
    expect(mdRows).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
    const adfLines = adfTables(renderReceipt(snap, 'adf') as AdfDoc)[1]!;
    expect(adfLines.slice(1).map((r) => Number(r[0]))).toEqual(mdRows);
    const text = renderReceipt(snap, 'text') as string;
    const textRows = text.split('\n').filter((l) => /^\s*\d+\s{2}/.test(l)).map((l) => Number(l.trim().split(/\s+/)[0]));
    expect(textRows).toEqual(mdRows);
  });

  it('a line row shows its state, money and the rules that object (SUPPORTED verdicts are not findings)', () => {
    const snap = mixedSnapshot(3); // line 2 is FLAGGED
    const adfLines = adfTables(renderReceipt(snap, 'adf') as AdfDoc)[1]!;
    const header = adfLines[0]!;
    const row2 = adfLines.find((r) => r[0] === '2')!;
    const col = (name: string) => row2[header.indexOf(name)];
    const l2 = snap.lines[1]!;
    expect(col('State')).toBe('FLAGGED');
    expect(col('Invoiced')).toBe(formatCents(l2.invoicedCents));
    expect(col('Disputed')).toBe(formatCents(l2.disputedCents));
    expect(col('Findings')).toBe('NO_FOOTPRINT');
    expect(col('Hours')).toBe('1.03');
  });

  it('names the invoice, vendor, period and state', () => {
    const snap = mixedSnapshot(2);
    for (const out of [renderReceipt(snap, 'markdown') as string, renderReceipt(snap, 'text') as string, JSON.stringify(renderReceipt(snap, 'adf'))]) {
      expect(out).toContain('INV-2026-11');
      expect(out).toContain('vendor-1');
      expect(out).toContain('2026-11-01 to 2026-11-30');
      expect(out).toContain('IN_REVIEW');
    }
  });

  it('escapes table-breaking characters and flattens newlines in markdown', () => {
    const snap = mixedSnapshot(1, () => 'a | b\nc *d*');
    const md = renderReceipt(snap, 'markdown') as string;
    const row = md.split('\n').find((l) => l.startsWith('| 1 |'))!;
    expect(row).toContain('a \\| b c \\*d\\*');
    // 12 columns -> 13 unescaped pipes
    expect(row.replace(/\\\|/g, '').split('|')).toHaveLength(14);
  });

  it('escapes underscores that could start emphasis but keeps enum names readable', () => {
    const snap = makeSnapshot({
      lines: [makeLineRecord({ state: 'FLAGGED', disputedCents: c(96_000), description: '_init_ helper', verdicts: [verdict()] })],
    });
    const md = renderReceipt(snap, 'markdown') as string;
    const row = md.split('\n').find((l) => l.startsWith('| 1 |'))!;
    expect(row).toContain('\\_init\\_ helper');
    expect(row).toContain('| NO_FOOTPRINT |');
    expect(md).toContain('Invoice state IN_REVIEW');
  });

  it('ADF is a valid doc: version 1, no empty text nodes, header and row widths agree', () => {
    const snap = makeSnapshot({ lines: [makeLineRecord({ personKey: undefined, ticketKey: undefined, minutes: undefined, kind: 'MILESTONE', milestoneId: 'M1' })] });
    const doc = renderReceipt(snap, 'adf') as AdfDoc;
    expect(doc.type).toBe('doc');
    expect(doc.version).toBe(1);
    for (const t of adfTextNodes(doc)) expect(t.text!.length).toBeGreaterThan(0);
    for (const table of adfTables(doc)) for (const row of table) expect(row).toHaveLength(table[0]!.length);
    const lines = adfTables(doc)[1]!;
    expect(lines[1]![lines[0]!.indexOf('Ticket')]).toBe('M1'); // milestone lines show their milestone id
    expect(lines[1]![lines[0]!.indexOf('Hours')]).toBe('');
  });

  it('works for an invoice with no lines', () => {
    const snap = makeSnapshot({ lines: [] });
    const zero = formatCents(c(0));
    for (const t of [markdownTotals(renderReceipt(snap, 'markdown') as string), textTotals(renderReceipt(snap, 'text') as string), adfTotals(renderReceipt(snap, 'adf') as AdfDoc)]) {
      expect(t).toEqual({ Invoiced: zero, Released: zero, Held: zero, Disputed: zero, Credited: zero });
    }
  });

  it('is pure: rendering twice gives the same output and leaves the snapshot unchanged', () => {
    const snap = mixedSnapshot(20);
    const before = structuredClone(snap);
    expect(renderReceipt(snap, 'adf')).toEqual(renderReceipt(snap, 'adf'));
    expect(renderReceipt(snap, 'markdown')).toBe(renderReceipt(snap, 'markdown'));
    expect(snap).toEqual(before);
  });
});

describe('core/receipt: summaryMd', () => {
  it('states the five totals and lists open exceptions (FLAGGED, CONTESTED, REJECTED) only', () => {
    const snap = mixedSnapshot(12);
    const md = summaryMd(snap);
    const want = expectedTotals(snap);
    for (const label of TOTAL_LABELS) expect(md).toContain(`${label} ${want[label]}`);
    const listed = [...md.matchAll(/^- Line (\d+) · (\w+)/gm)].map((m) => [Number(m[1]), m[2]]);
    const open = snap.lines.filter((l) => ['FLAGGED', 'CONTESTED', 'REJECTED'].includes(l.state)).map((l) => [l.lineNo, l.state]);
    expect(listed).toEqual(open);
    expect(md).not.toMatch(/more flagged line/);
  });

  it('stays under 8,000 characters for 200 lines and lists at most the first 20 flagged lines', () => {
    const snap = mixedSnapshot(200);
    const md = summaryMd(snap);
    expect(md.length).toBeLessThanOrEqual(SUMMARY_MD_MAX);
    const listed = [...md.matchAll(/^- Line (\d+)/gm)].map((m) => Number(m[1]));
    const open = snap.lines.filter((l) => ['FLAGGED', 'CONTESTED', 'REJECTED'].includes(l.state)).map((l) => l.lineNo);
    expect(open.length).toBeGreaterThan(SUMMARY_MAX_FLAGGED);
    expect(listed).toEqual(open.slice(0, SUMMARY_MAX_FLAGGED));
    expect(md).toContain(`_and ${open.length - SUMMARY_MAX_FLAGGED} more flagged lines_`);
  });

  it('stays under 8,000 characters with 200 flagged lines carrying 255-character descriptions and long headers', () => {
    const long = 'x'.repeat(255);
    const base = mixedSnapshot(200, () => long);
    const snap: InvoiceSnapshot = {
      header: makeHeader({ invoiceNumber: 'N'.repeat(500), vendorId: 'V'.repeat(500) }),
      state: 'IN_REVIEW',
      lines: base.lines.map((l) => ({ ...l, state: 'FLAGGED' as const, disputedCents: l.heldCents, verdicts: [verdict()] })),
    };
    const md = summaryMd(snap);
    expect(md.length).toBeLessThanOrEqual(SUMMARY_MD_MAX);
    expect([...md.matchAll(/^- Line /gm)]).toHaveLength(SUMMARY_MAX_FLAGGED);
    expect(md).toContain('_and 180 more flagged lines_');
  });

  it('says so when nothing is open', () => {
    const snap = makeSnapshot({ lines: [makeLineRecord({ state: 'SETTLED', releasedCents: c(96_000), heldCents: c(0) })] });
    const md = summaryMd(snap);
    expect(md).toContain('No open exceptions.');
    expect(md).not.toMatch(/^- Line/m);
  });

  it('agrees with the full receipt on totals', () => {
    const snap = mixedSnapshot(34);
    const md = summaryMd(snap);
    for (const [label, value] of Object.entries(markdownTotals(renderReceipt(snap, 'markdown') as string))) expect(md).toContain(`${label} ${value}`);
  });
});
