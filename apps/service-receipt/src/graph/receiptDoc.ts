// The receipt as a Teamwork Graph Document (graph:connector `sr-receipts`, ARCHITECTURE.md section 6, "Graph").
// Pure: no clock, no I/O. Its text is a whitelist: invoice number, vendor, period, status, line counts per state,
// and the rule and ticket behind each open question. No amounts, rates, person names, vendor notes or free text
// (connectors must not carry regulated financial data): a milestone id is echoed only when it is one of the
// contract's own milestones and looks like an id. Visibility is limited to named Atlassian accounts (the
// request's reporter and the people who acted on the invoice), not the whole workspace.
import type { InvoiceSnapshot, LineState, RuleId } from '../core/types';

export const RECEIPT_OBJECT_TYPE = 'atlassian:document';
export const MAX_ASSOCIATIONS = 500;
export const MAX_VIEWERS = 50;

export interface ReceiptDocInput {
  snap: InvoiceSnapshot;
  vendorName: string;
  /** The Jira request the invoice arrived on (SRVI-2). */
  requestKey: string;
  /** https://<site>.atlassian.net, without a trailing slash. */
  siteUrl: string;
  /** ISO instant of this push; also the update sequence number (ms), so later pushes always win. */
  now: string;
  /** Milestone ids defined in the contract (SOW); any other milestone text is not echoed. */
  knownMilestones?: string[];
  /** Atlassian account ids that may see the Document (reporter and people who acted on the invoice). */
  viewers: string[];
}

const SAFE_ID = /^[A-Za-z0-9._-]{1,24}$/;

const STATE_WORD: Record<LineState, string> = {
  PENDING: 'not checked yet',
  CLEAN: 'clean',
  FLAGGED: 'flagged, waiting for the vendor',
  CONTESTED: 'contested, waiting for the buyer',
  REJECTED: 'contest rejected',
  SETTLED: 'settled',
};

const RULE_WORD: Record<RuleId, string> = {
  BILLED_TWICE: 'billed twice',
  NOT_ON_ROSTER: 'person not on the roster',
  RATE_DRIFT: 'rate differs from the contract',
  OUT_OF_SCOPE: 'outside the agreed scope',
  CAP_OVERRUN: 'over the contract cap',
  LATE_EVIDENCE: 'work logged after the cutoff',
  ACCEPTANCE_NOT_MET: 'milestone acceptance not met',
  ACCEPTED_BEFORE_PERIOD: 'work accepted before the period',
  NO_FOOTPRINT: 'no footprint on the ticket',
};

const INVOICE_WORD: Record<string, string> = {
  DRAFT: 'draft',
  BLOCKED_ARREARS: 'blocked until earlier questions are answered',
  RECEIVED: 'received',
  MATCHING: 'being checked',
  MATCH_FAILED: 'check failed, retrying',
  IN_REVIEW: 'in review',
  CLOSED: 'closed',
};

export const receiptExternalId = (invoiceId: string): string => `receipt-${invoiceId}`;

/** The plain-text body Rovo Search indexes. */
export function receiptText(input: ReceiptDocInput): string {
  const { snap, vendorName, requestKey } = input;
  const h = snap.header;
  const counts = new Map<LineState, number>();
  for (const l of snap.lines) counts.set(l.state, (counts.get(l.state) ?? 0) + 1);
  const countText = [...counts.entries()].map(([s, n]) => `${n} ${STATE_WORD[s]}`).join(', ');
  const open = [...snap.lines]
    .filter((l) => l.state === 'FLAGGED' || l.state === 'CONTESTED' || l.state === 'REJECTED')
    .sort((a, b) => a.lineNo - b.lineNo)
    .map((l) => {
      const rules = l.verdicts.filter((v) => v.status !== 'SUPPORTED').map((v) => RULE_WORD[v.rule] ?? v.rule);
      const knownMs = l.milestoneId && SAFE_ID.test(l.milestoneId) && (input.knownMilestones ?? []).includes(l.milestoneId);
      const what = l.ticketKey ? `ticket ${l.ticketKey}` : l.milestoneId ? (knownMs ? `milestone ${l.milestoneId}` : 'a milestone') : 'no ticket';
      return `line ${l.lineNo} (${what}): ${rules.length ? rules.join(', ') : STATE_WORD[l.state]}`;
    });
  const tickets = ticketKeys(snap);
  return [
    `Service Receipt for invoice ${h.invoiceNumber} from ${vendorName}, period ${h.periodStart} to ${h.periodEnd}, on Jira request ${requestKey}.`,
    `Status: ${INVOICE_WORD[snap.state] ?? snap.state}. ${snap.lines.length} lines: ${countText || 'none'}.`,
    open.length ? `Open questions: ${open.join('; ')}.` : 'No open questions.',
    tickets.length ? `Billed Jira tickets: ${tickets.join(', ')}.` : '',
    'Every line is checked against the Jira tickets, worklogs and comments behind it. Amounts are in the receipt on the request.',
  ]
    .filter(Boolean)
    .join('\n');
}

function ticketKeys(snap: InvoiceSnapshot): string[] {
  return [...new Set(snap.lines.map((l) => l.ticketKey).filter((k): k is string => typeof k === 'string' && k.length > 0))].sort((a, b) =>
    a.localeCompare(b, 'en', { numeric: true }),
  );
}

/** The Document object for graph.setObjects (SDK 5.4.1 shape: category 'DOCUMENT', associations as a list). */
export function receiptDocument(input: ReceiptDocInput) {
  const { snap, vendorName, requestKey, siteUrl, now } = input;
  const h = snap.header;
  const associated = [requestKey, ...ticketKeys(snap).filter((k) => k !== requestKey)].slice(0, MAX_ASSOCIATIONS);
  return {
    schemaVersion: '1.0',
    id: receiptExternalId(h.invoiceId),
    updateSequenceNumber: Date.parse(now),
    displayName: `Receipt: invoice ${h.invoiceNumber} (${vendorName})`,
    description: `Line-by-line receipt for invoice ${h.invoiceNumber}, ${h.periodStart} to ${h.periodEnd}`,
    url: `${siteUrl}/browse/${requestKey}`,
    createdAt: h.submittedAt,
    lastUpdatedAt: now,
    permissions: [{ accessControls: [{ principals: [...new Set(input.viewers)].slice(0, MAX_VIEWERS).map((id) => ({ type: 'USER' as const, atlassianAccountId: id })) }] }],
    associations: { lastUpdatedAt: now, set: [{ associationType: 'issueIdOrKeys', values: associated }] },
    'atlassian:document': {
      type: { category: 'DOCUMENT' as const, mimeType: 'text/plain' },
      content: { mimeType: 'text/plain', text: receiptText(input) },
      labels: ['service-receipt', 'invoice-receipt'],
    },
  };
}
