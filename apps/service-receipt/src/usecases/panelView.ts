// Read model for the issue panel: everything the UI shows, already formatted, so the frontend
// holds no money arithmetic. Read-only.
import { computeArrears } from '../core/arrears';
import { evaluateGate } from '../core/gates';
import { formatCents, minutesToHours } from '../core/money';
import { invoiceTotals } from '../core/totals';
import type { Cents, ContestState, EvidenceRef, FairPayKind, FairPayState, GateCode, InvoiceState, LineState, SkippedRow, VerdictStatus } from '../core/types';
import type { Ports } from '../ports';

export interface MoneyView {
  cents: number;
  text: string;
}

const money = (c: number): MoneyView => ({ cents: c, text: formatCents(c as Cents) });

export interface LineView {
  id: string;
  lineNo: number;
  kind: 'TM' | 'MILESTONE';
  state: LineState;
  description: string;
  person?: string;
  ticketKey?: string;
  milestoneId?: string;
  hours?: string;
  invoiced: MoneyView;
  disputed: MoneyView;
  held: MoneyView;
  released: MoneyView;
  credited: MoneyView;
  findings: { rule: string; status: VerdictStatus; atIssue: MoneyView; message: string; evidence: EvidenceRef[] }[];
  supporting: { rule: string; message: string }[];
  fairPayOpen: number;
  fairPay: { id: string; kind: FairPayKind; summary: string; state: FairPayState; evidence: EvidenceRef[] }[];
  contest?: { state: ContestState; openedAt: string };
}

export interface GateView {
  allowed: boolean;
  code: GateCode | null;
  message: string;
}

/** A line of another invoice of the same vendor that the buyer must answer before a short-pay. */
export interface BlockerView {
  invoiceId: string;
  invoiceNumber: string;
  lineId: string;
  lineNo: number;
  description: string;
  amount: MoneyView;
  since: string;
}

export interface InvoiceView {
  invoiceId: string;
  invoiceNumber: string;
  vendorName: string;
  periodStart: string;
  periodEnd: string;
  submittedAt: string;
  state: InvoiceState;
  linesTotal: number;
  linesDone: number;
  totals: { invoiced: MoneyView; released: MoneyView; held: MoneyView; disputed: MoneyView; credited: MoneyView };
  counts: Record<LineState, number>;
  lines: LineView[];
  skipped: SkippedRow[];
  gates: { release: GateView; shortPay: GateView; close: GateView };
  /** Lines of earlier invoices where the vendor's contest waits for the buyer (BUYER_ARREARS). */
  buyerOwes: BlockerView[];
  /** Lines the vendor still has to answer, on any invoice (VENDOR_ARREARS). */
  vendorOwes: number;
}

export async function panelView(ports: Pick<Ports, 'repo'>, issueKey: string): Promise<InvoiceView | null> {
  const { repo } = ports;
  const row = await repo.invoiceForIssue(issueKey);
  if (!row) return null;
  const snap = await repo.getInvoice(row.header.invoiceId);
  if (!snap) return null;
  const vendor = await repo.getVendor(row.header.vendorId);
  const source = await repo.getSource(row.header.invoiceId);
  const t = invoiceTotals(snap);
  // Readable names: invoice numbers instead of internal ids, people's names instead of roster keys.
  const vendorInvoices = await repo.listVendorInvoices(row.header.vendorId);
  const numberOf = new Map(vendorInvoices.map((s) => [s.header.invoiceId, s.header.invoiceNumber]));
  const sow = await repo.getSow(row.sowId);
  const nameOf = new Map((sow?.people ?? []).map((p) => [p.personKey, p.displayName]));
  const readable = (text: string): string => {
    let out = text;
    for (const [id, num] of numberOf) out = out.split(id).join(num);
    for (const [key, name] of nameOf) out = out.replace(new RegExp(`(^|[^\\p{L}\\p{N}_-])${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|[^\\p{L}\\p{N}_-])`, 'gu'), `$1${name}`);
    return out;
  };
  const readableRef = (e: EvidenceRef): EvidenceRef => ({ ...e, label: readable(e.label) });
  const counts: Record<LineState, number> = { PENDING: 0, CLEAN: 0, FLAGGED: 0, CONTESTED: 0, REJECTED: 0, SETTLED: 0 };
  for (const l of snap.lines) counts[l.state] += 1;
  const lines = [...snap.lines]
    .sort((a, b) => a.lineNo - b.lineNo)
    .map((l): LineView => {
      const v: LineView = {
        id: l.id,
        lineNo: l.lineNo,
        kind: l.kind,
        state: l.state,
        description: l.description,
        invoiced: money(l.invoicedCents),
        disputed: money(l.disputedCents),
        held: money(l.heldCents),
        released: money(l.releasedCents),
        credited: money(l.creditedCents),
        findings: l.verdicts
          .filter((x) => x.status !== 'SUPPORTED')
          .map((x) => ({ rule: x.rule, status: x.status, atIssue: money(x.atIssueCents), message: readable(x.message), evidence: x.evidence.map(readableRef) })),
        supporting: l.verdicts.filter((x) => x.status === 'SUPPORTED').map((x) => ({ rule: x.rule, message: readable(x.message) })),
        fairPayOpen: l.fairPay.filter((f) => f.state === 'OPEN').length,
        fairPay: l.fairPay.map((f) => ({ id: f.id, kind: f.kind, summary: readable(f.summary), state: f.state, evidence: f.evidence.map(readableRef) })),
      };
      if (l.contest) v.contest = { state: l.contest.state, openedAt: l.contest.openedAt };
      if (l.personKey !== undefined) v.person = nameOf.get(l.personKey) ?? l.personKey;
      if (l.ticketKey !== undefined) v.ticketKey = l.ticketKey;
      if (l.milestoneId !== undefined) v.milestoneId = l.milestoneId;
      if (l.minutes !== undefined) v.hours = minutesToHours(l.minutes);
      return v;
    });
  const arrears = computeArrears(row.header.vendorId, vendorInvoices);
  const gate = (g: 'RELEASE' | 'SHORT_PAY' | 'CLOSE'): GateView => {
    const d = evaluateGate(g, snap, arrears);
    return { allowed: d.allowed, code: d.code, message: d.message };
  };
  const byInvoice = new Map(vendorInvoices.map((s) => [s.header.invoiceId, s]));
  const buyerOwes: BlockerView[] = arrears.buyerOwes
    .filter((o) => o.invoiceId !== row.header.invoiceId)
    .map((o) => {
      const line = byInvoice.get(o.invoiceId)?.lines.find((l) => l.id === o.lineId);
      return {
        invoiceId: o.invoiceId,
        invoiceNumber: o.invoiceNumber,
        lineId: o.lineId,
        lineNo: o.lineNo,
        description: line?.description ?? '',
        amount: money(line?.disputedCents ?? 0),
        since: o.since,
      };
    });
  return {
    gates: { release: gate('RELEASE'), shortPay: gate('SHORT_PAY'), close: gate('CLOSE') },
    buyerOwes,
    vendorOwes: arrears.vendorOwes.length,
    invoiceId: row.header.invoiceId,
    invoiceNumber: row.header.invoiceNumber,
    vendorName: vendor?.name ?? row.header.vendorId,
    periodStart: row.header.periodStart,
    periodEnd: row.header.periodEnd,
    submittedAt: row.header.submittedAt,
    state: row.state,
    linesTotal: row.linesTotal,
    linesDone: row.linesDone,
    totals: {
      invoiced: money(t.invoicedCents),
      released: money(t.releasedCents),
      held: money(t.heldCents),
      disputed: money(t.disputedCents),
      credited: money(t.creditedCents),
    },
    counts,
    lines,
    skipped: source?.skipped ?? [],
  };
}
