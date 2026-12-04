// Runs every enabled rule over every line.
import { cents, minCents, sumCents } from './money';
import { RULES } from './rules/index';
import type { InvoiceLine, LineResult, RuleContext, Verdict, VerdictStatus } from './types';

const SEVERITY: Record<VerdictStatus, number> = { SUPPORTED: 0, PARTIAL: 1, UNSUPPORTED: 2 };

/** The worst status among the verdicts; SUPPORTED when there are none. */
export function worstStatus(verdicts: readonly Verdict[]): VerdictStatus {
  let worst: VerdictStatus = 'SUPPORTED';
  for (const v of verdicts) if (SEVERITY[v.status] > SEVERITY[worst]) worst = v.status;
  return worst;
}

/**
 * LineResult per line, in input order. status = worst verdict status (SUPPORTED when no rule
 * objects); disputedCents = min(invoiced, sum of atIssueCents over non-SUPPORTED verdicts).
 * ctx.priorLines for line i is lines[0..i-1] in the given order.
 */
export function matchInvoice(lines: InvoiceLine[], ctx: Omit<RuleContext, 'priorLines'>): LineResult[] {
  // Credit notes are out of scope and the parser refuses negative amounts. A negative line from
  // any other source would lift capOverrun's running total for every later line and give a
  // negative disputedCents, so it is refused here rather than matched (REV-11).
  for (const line of lines) {
    if (!Number.isSafeInteger(line.invoicedCents) || line.invoicedCents < 0) {
      throw new RangeError(`matchInvoice: line ${line.lineNo} amount ${String(line.invoicedCents)} is not a non-negative integer of cents`);
    }
  }
  return lines.map((line, i): LineResult => {
    // invoiceLines lets billedTwice find earlier lines by lineNo whatever the order (D-008).
    const lineCtx: RuleContext = { ...ctx, priorLines: lines.slice(0, i), invoiceLines: lines };
    const verdicts: Verdict[] = [];
    for (const { rule } of RULES) {
      const v = rule(line, lineCtx);
      if (v !== null) verdicts.push(v);
    }
    const atIssue = sumCents(verdicts.filter((v) => v.status !== 'SUPPORTED').map((v) => v.atIssueCents));
    return {
      lineId: line.id,
      status: worstStatus(verdicts),
      // Always within [0, invoiced].
      disputedCents: minCents(line.invoicedCents, cents(Math.max(0, atIssue))),
      verdicts,
    };
  });
}
