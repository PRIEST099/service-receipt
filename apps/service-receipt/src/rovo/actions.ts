// Rovo actions (GET), shared by the rovo:agent `checkweigher` and the rovo:mcp server `service-receipt-mcp`.
// Each one reads the work item as the caller first and refuses when the caller cannot see it. The work item comes
// from the agent's Jira context when present, else from the input; the caller is always the Forge principal,
// never an LLM-supplied value. Output is plain data, already readable (invoice numbers, people's names, money
// as text), for the agent to word. Nothing here writes.
import { route } from '@forge/api';
import { formatCents } from '../core/money';
import { scorecard } from '../core/scorecard';
import { invoiceTotals } from '../core/totals';
import type { Cents } from '../core/types';
import type { JiraCall } from '../jira/client';
import type { Ports } from '../ports';
import { panelView, type InvoiceView, type LineView } from '../usecases/panelView';

export interface ActionPayload {
  issueKey?: unknown;
  ticketKey?: unknown;
  context?: { jira?: { issueKey?: string } };
}

export interface ActionDeps {
  ports: Pick<Ports, 'repo'>;
  /** Jira as the caller (the Rovo user or MCP client's user). */
  userJira: JiraCall;
  ensureSchema: () => Promise<boolean>;
}

const KEY_RE = /^[A-Z][A-Z0-9_]+-[1-9][0-9]*$/;
const MAX_LINES = 15;

const STATE_LABEL: Record<string, string> = {
  PENDING: 'not checked yet',
  CLEAN: 'clean',
  FLAGGED: 'flagged, waiting for the vendor',
  CONTESTED: 'contested by the vendor, waiting for the buyer',
  REJECTED: 'contest rejected, short-pay allowed',
  SETTLED: 'settled',
};

const INVOICE_LABEL: Record<string, string> = {
  DRAFT: 'draft',
  BLOCKED_ARREARS: 'blocked until earlier contests are answered',
  RECEIVED: 'received',
  MATCHING: 'being checked',
  MATCH_FAILED: 'check failed, will retry',
  IN_REVIEW: 'in review',
  CLOSED: 'closed',
};

const pct = (f: number): number => Math.round(f * 1000) / 10;
const money = (c: number): string => formatCents(c as Cents);

function keyOf(raw: unknown): string | null {
  const key = (typeof raw === 'string' ? raw : '').trim().toUpperCase();
  return KEY_RE.test(key) ? key : null;
}

/** The work item the agent is looking at, else the one the input names. */
function contextKey(payload: ActionPayload): string | null {
  const fromContext = payload?.context?.jira?.issueKey;
  return keyOf(typeof fromContext === 'string' && fromContext ? fromContext : payload?.issueKey);
}

async function canSee(deps: ActionDeps, key: string): Promise<boolean> {
  const r = await deps.userJira('GET', route`/rest/api/3/issue/${key}?fields=summary`);
  return r.status >= 200 && r.status < 300;
}

/** Runs an action with the shared guards: schema ready, a well-formed key, a work item the caller can see. */
async function guarded(deps: ActionDeps, key: string | null, fn: (key: string) => Promise<unknown>): Promise<unknown> {
  try {
    if (!(await deps.ensureSchema())) return 'Service Receipt is still preparing its database on this site. Try again in a minute.';
    if (!key) return 'Give the key of an invoice work item, for example SRVI-1.';
    if (!(await canSee(deps, key))) return `You cannot see ${key}, or it does not exist.`;
    return await fn(key);
  } catch (e) {
    const ref = Math.random().toString(36).slice(2, 8);
    console.error(`rovo action error ${ref}`, e instanceof Error ? e.message : String(e));
    return `Service Receipt could not answer (reference ${ref}). Try again.`;
  }
}

function lineSummary(l: LineView) {
  return {
    line: l.lineNo,
    description: l.description,
    ...(l.person ? { person: l.person } : {}),
    ...(l.ticketKey ? { ticket: l.ticketKey } : {}),
    ...(l.milestoneId ? { milestone: l.milestoneId } : {}),
    ...(l.hours ? { hours: l.hours } : {}),
    status: STATE_LABEL[l.state] ?? l.state,
    invoiced: l.invoiced.text,
    disputed: l.disputed.text,
    released: l.released.text,
    credited: l.credited.text,
    findings: l.findings.map((f) => f.message),
    evidenceForTheVendor: l.fairPay.filter((f) => f.state === 'OPEN').map((f) => f.summary),
    ...(l.contest ? { contest: l.contest.state.toLowerCase() } : {}),
  };
}

const gateText = (g: { allowed: boolean; message: string }) => ({ allowed: g.allowed, why: g.message });

/** get-receipt: where an invoice stands, line by line, and what each next step is waiting for. */
export async function getReceipt(payload: ActionPayload, deps: ActionDeps): Promise<unknown> {
  return guarded(deps, contextKey(payload), async (key) => {
    const v = await panelView(deps.ports, key);
    if (!v) return `${key} has no invoice. Service Receipt checks invoices raised on its invoice project.`;
    const attention = v.lines.filter((l) => l.state !== 'CLEAN' && l.state !== 'PENDING');
    return {
      issueKey: key,
      invoiceNumber: v.invoiceNumber,
      vendor: v.vendorName,
      period: `${v.periodStart} to ${v.periodEnd}`,
      status: INVOICE_LABEL[v.state] ?? v.state,
      checked: `${v.linesDone} of ${v.linesTotal} lines`,
      totals: receiptTotals(v),
      lineCounts: Object.fromEntries(Object.entries(v.counts).filter(([, n]) => n > 0).map(([s, n]) => [STATE_LABEL[s] ?? s, n])),
      linesNeedingAttention: attention.slice(0, MAX_LINES).map(lineSummary),
      ...(attention.length > MAX_LINES ? { moreLinesNotShown: attention.length - MAX_LINES } : {}),
      nextSteps: { release: gateText(v.gates.release), shortPay: gateText(v.gates.shortPay), close: gateText(v.gates.close) },
      buyerStillOwesAnswers: v.buyerOwes.map((b) => ({ invoice: b.invoiceNumber, line: b.lineNo, description: b.description, amount: b.amount.text, since: b.since })),
      vendorStillOwesAnswers: v.vendorOwes,
      note: 'Every figure comes from Jira work items, worklogs and the statement of work. People decide; Service Receipt only shows the receipt.',
    };
  });
}

function receiptTotals(v: InvoiceView) {
  return { invoiced: v.totals.invoiced.text, released: v.totals.released.text, held: v.totals.held.text, disputed: v.totals.disputed.text, credited: v.totals.credited.text };
}

/** billed-for: every invoice line, on invoices the caller can see, that billed this Jira ticket. */
export async function billedFor(payload: ActionPayload, deps: ActionDeps): Promise<unknown> {
  const ticket = keyOf(payload?.ticketKey) ?? contextKey(payload);
  return guarded(deps, ticket, async (key) => {
    const ids = await deps.ports.repo.invoicesForTicket(key);
    const lines: (ReturnType<typeof lineSummary> & { invoice: string; invoiceWorkItem: string })[] = [];
    let invoicedCents = 0;
    let releasedCents = 0;
    let hidden = 0;
    for (const id of ids) {
      const row = await deps.ports.repo.getInvoiceRow(id);
      const issueKey = row?.issueKey;
      if (!issueKey || !(await canSee(deps, issueKey))) {
        hidden += 1;
        continue;
      }
      const v = await panelView(deps.ports, issueKey);
      for (const l of v?.lines ?? []) {
        if (l.ticketKey !== key) continue;
        lines.push({ invoice: v!.invoiceNumber, invoiceWorkItem: issueKey, ...lineSummary(l) });
        invoicedCents += l.invoiced.cents;
        releasedCents += l.released.cents;
      }
    }
    if (lines.length === 0) return hidden ? `${key} was billed on ${hidden} invoice(s) you cannot see.` : `No invoice has billed ${key}.`;
    return {
      ticket: key,
      lines,
      invoicedInTotal: money(invoicedCents),
      releasedInTotal: money(releasedCents),
      ...(hidden ? { invoicesYouCannotSee: hidden } : {}),
    };
  });
}

/** vendor-scorecard: how this invoice's vendor bills over all their invoices. */
export async function vendorScorecard(payload: ActionPayload, deps: ActionDeps): Promise<unknown> {
  return guarded(deps, contextKey(payload), async (key) => {
    const row = await deps.ports.repo.invoiceForIssue(key);
    if (!row) return `${key} has no invoice, so there is no vendor to score.`;
    const vendor = await deps.ports.repo.getVendor(row.header.vendorId);
    const invoices = await deps.ports.repo.listVendorInvoices(row.header.vendorId);
    const s = scorecard(invoices);
    let invoiced = 0, released = 0, credited = 0, contests = 0, upheld = 0, open = 0;
    for (const inv of invoices) {
      const t = invoiceTotals(inv);
      invoiced += t.invoicedCents;
      released += t.releasedCents;
      credited += t.creditedCents;
      for (const l of inv.lines) {
        if (!l.contest) continue;
        contests += 1;
        if (l.contest.state === 'UPHELD') upheld += 1;
        if (l.contest.state === 'OPEN') open += 1;
      }
    }
    return {
      vendor: vendor?.name ?? row.header.vendorId,
      invoices: invoices.map((i) => ({ invoice: i.header.invoiceNumber, period: `${i.header.periodStart} to ${i.header.periodEnd}`, status: INVOICE_LABEL[i.state] ?? i.state })),
      cleanLineRatePercent: pct(s.vendorCleanLineRate),
      buyerOverturnRatePercent: pct(s.buyerOverturnRate),
      contests: { total: contests, wonByVendor: upheld, waitingForBuyer: open },
      invoicedInTotal: money(invoiced),
      releasedInTotal: money(released),
      creditedInTotal: money(credited),
      definitions: {
        cleanLineRate: 'Checked lines with no objection, out of all checked lines.',
        buyerOverturnRate: 'Answered contests the buyer lost, out of all answered contests. A high rate means the buyer flags too much.',
      },
    };
  });
}
