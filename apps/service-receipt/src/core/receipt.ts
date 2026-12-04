// Receipt rendering: markdown, ADF (Atlassian Document Format object) and plain text.
// Every format is built from the same model (receiptModel), so the totals cannot disagree.
// PURE: no clock, no I/O.
import { formatCents, minutesToHours } from './money';
import { invoiceTotals } from './totals';
import type { InvoiceSnapshot, InvoiceTotals, LineRecord, LineState, ReceiptFormat } from './types';

export const SUMMARY_MD_MAX = 8000;

/** How many flagged lines summaryMd lists at most (ARCHITECTURE.md section 4, `sr-receipt`). */
export const SUMMARY_MAX_FLAGGED = 20;

/** Lines that still carry an open exception: shown as "flagged" in the summary. */
const OPEN_EXCEPTION_STATES: ReadonlySet<LineState> = new Set<LineState>(['FLAGGED', 'CONTESTED', 'REJECTED']);

const STATE_ORDER: readonly LineState[] = ['PENDING', 'CLEAN', 'FLAGGED', 'CONTESTED', 'REJECTED', 'SETTLED'];

/** Free text is cut to this many characters in every format (descriptions are 255 in SQL). */
const TEXT_MAX = 120;

export const TOTAL_LABELS = ['Invoiced', 'Released', 'Held', 'Disputed', 'Credited'] as const;
export type TotalLabel = (typeof TOTAL_LABELS)[number];

interface ReceiptRow {
  lineNo: string;
  state: LineState;
  description: string;
  person: string;
  ticket: string;
  hours: string;
  invoiced: string;
  released: string;
  held: string;
  disputed: string;
  credited: string;
  findings: string;
}

interface ReceiptModel {
  title: string;
  meta: string;
  totals: readonly (readonly [TotalLabel, string])[];
  counts: string;
  rows: ReceiptRow[];
}

function clip(text: string, max = TEXT_MAX): string {
  const oneLine = text.replace(/[\r\n\t]+/g, ' ').trim();
  return oneLine.length <= max ? oneLine : `${oneLine.slice(0, max - 1)}…`;
}

/** Rule ids of the verdicts that object (non-SUPPORTED), in verdict order. */
function findings(line: LineRecord): string[] {
  return line.verdicts.filter((v) => v.status !== 'SUPPORTED').map((v) => v.rule);
}

function totalsRows(t: InvoiceTotals): readonly (readonly [TotalLabel, string])[] {
  return [
    ['Invoiced', formatCents(t.invoicedCents)],
    ['Released', formatCents(t.releasedCents)],
    ['Held', formatCents(t.heldCents)],
    ['Disputed', formatCents(t.disputedCents)],
    ['Credited', formatCents(t.creditedCents)],
  ];
}

function stateCounts(lines: readonly LineRecord[]): string {
  const parts: string[] = [];
  for (const s of STATE_ORDER) {
    const n = lines.filter((l) => l.state === s).length;
    if (n > 0) parts.push(`${n} ${s}`);
  }
  return `${lines.length} lines${parts.length ? `: ${parts.join(', ')}` : ''}`;
}

function receiptModel(snap: InvoiceSnapshot): ReceiptModel {
  const h = snap.header;
  const lines = [...snap.lines].sort((a, b) => a.lineNo - b.lineNo);
  return {
    title: `Receipt for invoice ${clip(h.invoiceNumber, 60)}`,
    meta: `Vendor ${clip(h.vendorId, 60)} · Period ${h.periodStart} to ${h.periodEnd} · Invoice state ${snap.state}`,
    totals: totalsRows(invoiceTotals(snap)),
    counts: stateCounts(lines),
    rows: lines.map((l) => ({
      lineNo: String(l.lineNo),
      state: l.state,
      description: clip(l.description),
      person: clip(l.personKey ?? '', 40),
      ticket: clip(l.ticketKey ?? l.milestoneId ?? '', 40),
      hours: l.minutes === undefined ? '' : minutesToHours(l.minutes),
      invoiced: formatCents(l.invoicedCents),
      released: formatCents(l.releasedCents),
      held: formatCents(l.heldCents),
      disputed: formatCents(l.disputedCents),
      credited: formatCents(l.creditedCents),
      findings: findings(l).join(', '),
    })),
  };
}

const ROW_HEADERS = ['#', 'State', 'Description', 'Person', 'Ticket', 'Hours', 'Invoiced', 'Released', 'Held', 'Disputed', 'Credited', 'Findings'] as const;

function rowCells(r: ReceiptRow): string[] {
  return [r.lineNo, r.state, r.description, r.person, r.ticket, r.hours, r.invoiced, r.released, r.held, r.disputed, r.credited, r.findings];
}

// ---- markdown ----------------------------------------------------------------------------------

/**
 * Escape text for a markdown table cell or inline run. An underscore between two word
 * characters (IN_REVIEW, NO_FOOTPRINT) cannot start emphasis, so it is left as is.
 */
function mdEscape(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .replace(/([*`[\]<>#])/g, '\\$1')
    .replace(/_/g, (u, at: number, s: string) => (/\w/.test(s[at - 1] ?? '') && /\w/.test(s[at + 1] ?? '') ? u : '\\_'));
}

function mdRow(cells: readonly string[]): string {
  return `| ${cells.join(' | ')} |`;
}

function renderMarkdown(m: ReceiptModel): string {
  const out: string[] = [];
  out.push(`# ${mdEscape(m.title)}`, '', mdEscape(m.meta), '');
  out.push(mdRow(['Total', 'Amount']), mdRow(['---', '---:']));
  for (const [label, value] of m.totals) out.push(mdRow([label, value]));
  out.push('', mdEscape(m.counts), '', '## Lines', '');
  out.push(mdRow([...ROW_HEADERS]), mdRow(ROW_HEADERS.map((_, i) => (i >= 5 && i <= 10 ? '---:' : '---'))));
  for (const r of m.rows) out.push(mdRow(rowCells(r).map(mdEscape)));
  return `${out.join('\n')}\n`;
}

// ---- plain text --------------------------------------------------------------------------------

function renderText(m: ReceiptModel): string {
  const out: string[] = [];
  out.push(m.title, m.meta, '');
  const labelWidth = Math.max(...m.totals.map(([l]) => l.length));
  const valueWidth = Math.max(...m.totals.map(([, v]) => v.length));
  for (const [label, value] of m.totals) out.push(`${label.padEnd(labelWidth)}  ${value.padStart(valueWidth)}`);
  out.push('', m.counts, '');
  const table = [[...ROW_HEADERS], ...m.rows.map(rowCells)];
  const widths = ROW_HEADERS.map((_, i) => Math.max(...table.map((row) => row[i]!.length)));
  const rightAligned = new Set([0, 5, 6, 7, 8, 9, 10]);
  for (const row of table) {
    out.push(
      row
        .map((cell, i) => (rightAligned.has(i) ? cell.padStart(widths[i]!) : cell.padEnd(widths[i]!)))
        .join('  ')
        .trimEnd(),
    );
  }
  return `${out.join('\n')}\n`;
}

// ---- ADF ---------------------------------------------------------------------------------------

export interface AdfNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: AdfNode[];
  text?: string;
  marks?: { type: string }[];
}

export interface AdfDoc {
  type: 'doc';
  version: 1;
  content: AdfNode[];
}

function adfText(text: string, strong = false): AdfNode[] {
  // ADF forbids empty text nodes: an empty cell is a paragraph without content.
  if (text === '') return [];
  return [strong ? { type: 'text', text, marks: [{ type: 'strong' }] } : { type: 'text', text }];
}

function adfParagraph(text: string, strong = false): AdfNode {
  return { type: 'paragraph', content: adfText(text, strong) };
}

function adfTable(head: readonly string[], rows: readonly (readonly string[])[]): AdfNode {
  return {
    type: 'table',
    attrs: { isNumberColumnEnabled: false, layout: 'default' },
    content: [
      { type: 'tableRow', content: head.map((h) => ({ type: 'tableHeader', content: [adfParagraph(h, true)] })) },
      ...rows.map((r) => ({ type: 'tableRow', content: r.map((c) => ({ type: 'tableCell', content: [adfParagraph(c)] })) })),
    ],
  };
}

function renderAdf(m: ReceiptModel): AdfDoc {
  return {
    type: 'doc',
    version: 1,
    content: [
      { type: 'heading', attrs: { level: 2 }, content: adfText(m.title) },
      adfParagraph(m.meta),
      adfTable(['Total', 'Amount'], m.totals.map(([l, v]) => [l, v])),
      adfParagraph(m.counts),
      { type: 'heading', attrs: { level: 3 }, content: adfText('Lines') },
      adfTable(ROW_HEADERS, m.rows.map(rowCells)),
    ],
  };
}

/** 'markdown' and 'text' return a string; 'adf' returns an ADF doc object. Totals agree across formats. */
export function renderReceipt(snap: InvoiceSnapshot, as: ReceiptFormat): string | object {
  const m = receiptModel(snap);
  switch (as) {
    case 'markdown':
      return renderMarkdown(m);
    case 'text':
      return renderText(m);
    case 'adf':
      return renderAdf(m);
    default: {
      const never: never = as;
      throw new Error(`renderReceipt: unknown format ${String(never)}`);
    }
  }
}

// ---- summary -----------------------------------------------------------------------------------

/**
 * Totals plus the first 20 flagged lines; always at most SUMMARY_MD_MAX characters.
 * "Flagged" here means an open exception: state FLAGGED, CONTESTED or REJECTED (DECISIONS.md).
 * Lines are listed by lineNo. When the character budget runs out first, fewer lines are
 * listed and the footer says how many were left out.
 */
export function summaryMd(snap: InvoiceSnapshot): string {
  const m = receiptModel(snap);
  const flagged = [...snap.lines].filter((l) => OPEN_EXCEPTION_STATES.has(l.state)).sort((a, b) => a.lineNo - b.lineNo);

  const head: string[] = [
    `**${mdEscape(m.title)}**`,
    mdEscape(m.meta),
    '',
    m.totals.map(([l, v]) => `${l} ${v}`).join(' · '),
    mdEscape(m.counts),
    '',
    flagged.length === 0 ? 'No open exceptions.' : `Open exceptions: ${flagged.length}`,
  ];
  let text = head.join('\n');

  const footerFor = (omitted: number): string => (omitted > 0 ? `\n_and ${omitted} more flagged line${omitted === 1 ? '' : 's'}_` : '');
  // Reserve room for the longest possible footer so adding it can never cross the limit.
  const footerReserve = footerFor(flagged.length).length;

  let listed = 0;
  for (const l of flagged.slice(0, SUMMARY_MAX_FLAGGED)) {
    const rules = findings(l).join(', ') || 'no finding';
    const item = `\n- Line ${l.lineNo} · ${l.state} · ${formatCents(l.disputedCents)} disputed of ${formatCents(l.invoicedCents)} · ${rules} · ${mdEscape(clip(l.description, 80))}`;
    if (text.length + item.length + footerReserve > SUMMARY_MD_MAX) break;
    text += item;
    listed += 1;
  }
  text += footerFor(flagged.length - listed);
  // Hard guarantee (the budget above already keeps us under it).
  return text.length <= SUMMARY_MD_MAX ? text : `${text.slice(0, SUMMARY_MD_MAX - 1)}…`;
}
