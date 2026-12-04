// Adversarial: gates and the line machine.
import { describe, expect, it } from 'vitest';
import { computeArrears } from '../../src/core/arrears';
import { parseInvoiceCsv } from '../../src/core/csv';
import { evaluateGate } from '../../src/core/gates';
import { applyLineEvent } from '../../src/core/lineMachine';
import type { InvoiceSnapshot } from '../../src/core/types';
import { c, makeHeader, makeLineRecord, makeSnapshot } from '../helpers/builders';
import { OPTS, csv, row } from './helpers';

/** October invoice with one FLAGGED line the vendor never answered. */
const october: InvoiceSnapshot = makeSnapshot({
  header: makeHeader({ invoiceId: 'inv-oct', invoiceNumber: 'INV-2026-10', periodStart: '2026-10-01', periodEnd: '2026-10-31', submittedAt: '2026-11-01T09:00:00.000Z' }),
  lines: [makeLineRecord({ id: 'oct-1', state: 'FLAGGED', disputedCents: c(96_000) })],
});

function draftFrom(periodStart: string, periodEnd: string): InvoiceSnapshot {
  const parsed = parseInvoiceCsv(csv(row({ period_start: periodStart, period_end: periodEnd })), OPTS);
  expect(parsed.header).not.toBeNull(); // the parser accepts whatever period the vendor writes
  return { header: parsed.header!, state: 'DRAFT', lines: [] };
}

describe('G1 SUBMIT gate: vendor-written period dodges VENDOR_ARREARS', () => {
  const arrears = computeArrears('vendor-1', [october]);

  it('baseline: November 1-30 is refused while October line 1 is unanswered', () => {
    expect(evaluateGate('SUBMIT', draftFrom('2026-11-01', '2026-11-30'), arrears).code).toBe('VENDOR_ARREARS');
  });

  it('starting the period one day earlier (Oct 31) is still refused', () => {
    // Currently allowed: 2026-10-31 < 2026-10-31 is false, so October is not "earlier".
    expect(evaluateGate('SUBMIT', draftFrom('2026-10-31', '2026-11-30'), arrears).allowed).toBe(false);
  });

  it('a period starting in 1900 is still refused', () => {
    // REV-3: the parser now refuses a period longer than 92 days, so this draft never exists...
    const parsed = parseInvoiceCsv(csv(row({ period_start: '1900-01-01', period_end: '2026-11-30' })), OPTS);
    expect(parsed.header).toBeNull();
    expect(parsed.warnings[0]?.code).toBe('HEADER_MISMATCH');
    // ...and a snapshot carrying that period from any other source is still refused by the gate.
    const draft: InvoiceSnapshot = { header: { ...draftFrom('2026-11-01', '2026-11-30').header, periodStart: '1900-01-01' }, state: 'DRAFT', lines: [] };
    expect(evaluateGate('SUBMIT', draft, arrears).allowed).toBe(false);
  });

  it('an earlier invoice whose period was written to end in 2099 still counts as arrears for later submissions', () => {
    const farOct: InvoiceSnapshot = { ...october, header: { ...october.header, periodEnd: '2099-12-31' } };
    const a = computeArrears('vendor-1', [farOct]);
    expect(evaluateGate('SUBMIT', draftFrom('2026-11-01', '2026-11-30'), a).allowed).toBe(false);
  });
});

describe('G2 SHORT_PAY accepts any allowed GateDecision, including one evaluated for RELEASE', () => {
  it('a RELEASE decision cannot authorise a short-pay the SHORT_PAY gate refuses', () => {
    const line = makeLineRecord({
      state: 'FLAGGED',
      disputedCents: c(96_000),
      fairPay: [{ id: 'fp1', kind: 'REOPENED_IN_PERIOD', source: 'jira', summary: 's', evidence: [], state: 'OPEN' }],
    });
    const snap = makeSnapshot({ lines: [line] });
    const arrears = computeArrears('vendor-1', [snap]);
    expect(evaluateGate('SHORT_PAY', snap, arrears).code).toBe('OPEN_FAIR_PAY');
    const releaseGate = evaluateGate('RELEASE', snap, arrears);
    const r = applyLineEvent(line, { type: 'SHORT_PAY', gate: releaseGate });
    // Currently ok: $960 credited while Fair-Pay evidence is still open.
    expect(r.ok).toBe(false);
  });
});

describe('G3 a zero-dispute FLAGGED line can be SETTLED with its contest still OPEN (permanent buyer arrears)', () => {
  // 0.02 h (1 min) at $120.01 when the card is $120.00: mulRate rounds both to $2.00. This used to
  // be RATE_DRIFT PARTIAL with $0 at issue, a FLAGGED line holding $2.00 with nothing disputed.
  it('the CSV row that produced the $0 flag is now SUPPORTED: rateDrift compares amounts (REV-1)', async () => {
    const { matchInvoice } = await import('../../src/core/match');
    const { makeCtx } = await import('../helpers/builders');
    const parsed = parseInvoiceCsv(csv(row({ hours: '0.02', rate: '120.01', amount: '2.00' })), OPTS);
    expect(parsed.lines).toHaveLength(1);
    const { priorLines: _p, ...ctx } = makeCtx({ invoice: parsed.header! });
    const [res] = matchInvoice(parsed.lines, ctx);
    expect(res!.status).toBe('SUPPORTED');
    expect(res!.disputedCents).toBe(0);
  });

  // Any rule whose amount at issue rounds to 0 (lateEvidence on a tiny rate, a RECHECK lowering
  // the dispute) still yields a FLAGGED line disputing nothing; the line machine must cope.
  it('CONTEST then RELEASE leaves no OPEN contest on a SETTLED line', async () => {
    const { pendingLine } = await import('../../src/core/lineMachine');
    const parsed = parseInvoiceCsv(csv(row({ hours: '0.02', rate: '120.01', amount: '2.00' })), OPTS);
    const zeroFlag = {
      lineId: parsed.lines[0]!.id,
      status: 'PARTIAL' as const,
      disputedCents: c(0),
      verdicts: [{ rule: 'LATE_EVIDENCE' as const, status: 'PARTIAL' as const, atIssueCents: c(0), message: 'rounded to 0', evidence: [] }],
    };

    let line = pendingLine(parsed.lines[0]!);
    const step = (ev: Parameters<typeof applyLineEvent>[1]) => {
      const r = applyLineEvent(line, ev);
      if (!r.ok) throw new Error(r.refusal.message);
      line = r.line;
    };
    step({ type: 'MATCHED', result: zeroFlag });
    expect(line.state).toBe('FLAGGED');
    step({ type: 'CONTEST', at: '2026-12-02T10:00:00.000Z' });
    step({ type: 'RELEASE' });
    expect(line.state === 'SETTLED' && line.contest?.state === 'OPEN').toBe(false);

    // The contest can be answered, and once it is nothing holds the vendor's other invoices.
    const stuck: InvoiceSnapshot = { header: parsed.header!, state: 'IN_REVIEW', lines: [line] };
    const other = makeSnapshot({ lines: [makeLineRecord({ state: 'SETTLED', heldCents: c(0), releasedCents: c(96_000) })] });
    expect(evaluateGate('CLOSE', stuck, computeArrears('vendor-1', [stuck, other])).allowed).toBe(false);
    const upheld = applyLineEvent(line, { type: 'UPHOLD' });
    expect(upheld.ok).toBe(true);
    if (!upheld.ok) return;
    const answered: InvoiceSnapshot = { ...stuck, lines: [upheld.line] };
    const arrears = computeArrears('vendor-1', [answered, other]);
    expect(evaluateGate('CLOSE', other, arrears).allowed).toBe(true);
    expect(evaluateGate('CLOSE', answered, arrears).allowed).toBe(true);
  });
});
