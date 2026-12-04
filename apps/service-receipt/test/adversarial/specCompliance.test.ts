// Adversarial spec-compliance probes (M1 review). Each test asserts the behaviour the
// architecture requires; a failing test is a finding.
import { describe, expect, it } from 'vitest';
import {
  applyLineEvent,
  computeArrears,
  evaluateGate,
  matchInvoice,
  parseInvoiceCsv,
  pendingLine,
  releaseUndisputed,
  toErpCsv,
  defaultEnabledRules,
} from '../../src/core/index';
import type { Cents, InvoiceSnapshot, LineRecord, Sow, TicketEvidence } from '../../src/core/types';

const c = (n: number) => n as Cents;

const sow: Sow = {
  id: 'sow',
  capCents: c(100_000_000),
  graceDays: 3,
  scope: { projects: ['CHK'], epics: [] },
  rates: { dev: c(12_000) },
  roster: [{ personKey: 'alice', role: 'dev', activeFrom: '2026-01-01' }],
  milestones: [],
};
const ticket: TicketEvidence = {
  key: 'CHK-1',
  exists: true,
  projectKey: 'CHK',
  reopenedInPeriod: false,
  footprints: [{ personKey: 'alice', kind: 'assignee', at: '2026-11-02T09:00:00.000Z' }],
  worklogs: [{ personKey: 'alice', minutes: 15, started: '2026-11-02T09:00:00.000Z', created: '2026-11-02T10:00:00.000Z' }],
};

function ingestAndMatch(invoiceNumber: string, csvRow: string): InvoiceSnapshot {
  const csv =
    'invoice_number,vendor,period_start,period_end,line_no,kind,person,role,ticket,hours,rate,amount,milestone,description\n' +
    `${invoiceNumber},,2026-11-01,2026-11-30,${csvRow}\n`;
  const parsed = parseInvoiceCsv(csv, { maxLines: 200, maxBytes: 262144, vendorId: 'v1', submittedAt: '2026-12-01T09:00:00.000Z' });
  expect(parsed.skipped).toEqual([]);
  const header = parsed.header!;
  const results = matchInvoice(parsed.lines, {
    invoice: header,
    sow,
    ledger: [],
    tickets: { 'CHK-1': ticket },
    counts: {},
    enabled: defaultEnabledRules(false),
  });
  const lines = parsed.lines.map((l, i) => {
    const r = applyLineEvent(pendingLine(l), { type: 'MATCHED', result: results[i]! });
    if (!r.ok) throw new Error(r.refusal.message);
    return r.line;
  });
  return { header, state: 'IN_REVIEW', lines };
}

describe('adversarial: a contested line can be SETTLED with its contest still OPEN', () => {
  // 15 min at $120.01/h vs a $120.00 card: mulRate(15,12001) = mulRate(15,12000) = 3000.
  // rateDrift used to fire PARTIAL with 0 at issue (FLAGGED, disputed 0); it now compares amounts
  // and finds nothing at issue (REV-1). The line-machine defect is still exercised below with a
  // flag whose amount at issue rounded to 0, which other rules (lateEvidence) can still produce.
  const row = '1,TM,alice,dev,CHK-1,0.25,120.01,30.00,,Quick fix';

  it('the $0 rate flag no longer exists: the row matches SUPPORTED and is CLEAN', () => {
    const snap = ingestAndMatch('INV-A', row);
    expect(snap.lines[0]!.state).toBe('CLEAN');
    expect(snap.lines[0]!.disputedCents).toBe(0);
  });

  /** INV-A with its one line FLAGGED and disputing 0 (a rule whose amount at issue rounded to 0). */
  function zeroFlagged(): InvoiceSnapshot {
    const csv =
      'invoice_number,vendor,period_start,period_end,line_no,kind,person,role,ticket,hours,rate,amount,milestone,description\n' +
      `INV-A,,2026-11-01,2026-11-30,${row}\n`;
    const parsed = parseInvoiceCsv(csv, { maxLines: 200, maxBytes: 262144, vendorId: 'v1', submittedAt: '2026-12-01T09:00:00.000Z' });
    const l = parsed.lines[0]!;
    const r = applyLineEvent(pendingLine(l), {
      type: 'MATCHED',
      result: {
        lineId: l.id,
        status: 'PARTIAL',
        disputedCents: c(0),
        verdicts: [{ rule: 'LATE_EVIDENCE', status: 'PARTIAL', atIssueCents: c(0), message: 'rounded to 0', evidence: [] }],
      },
    });
    if (!r.ok) throw new Error(r.refusal.message);
    return { header: parsed.header!, state: 'IN_REVIEW', lines: [r.line] };
  }

  it('the flagged line is answered (CONTEST) and then RELEASE must not leave an OPEN contest on a SETTLED line', () => {
    const snap = zeroFlagged();
    const flagged = snap.lines[0]!;
    expect(flagged.state).toBe('FLAGGED');
    expect(flagged.disputedCents).toBe(0);

    const contested = applyLineEvent(flagged, { type: 'CONTEST', at: '2026-12-02T09:00:00.000Z' });
    expect(contested.ok).toBe(true);
    const released = applyLineEvent((contested as { ok: true; line: LineRecord }).line, { type: 'RELEASE' });
    expect(released.ok).toBe(true);
    const line = (released as { ok: true; line: LineRecord }).line;
    // Invariant the spec relies on: SETTLED is terminal, so an OPEN contest on it can never be answered.
    const settledWithOpenContest = line.state === 'SETTLED' && line.contest?.state === 'OPEN';
    expect(settledWithOpenContest).toBe(false);
  });

  it('consequence: the contest can still be answered, and CLOSE waits for it', () => {
    const a = zeroFlagged();
    let l = (applyLineEvent(a.lines[0]!, { type: 'CONTEST', at: '2026-12-02T09:00:00.000Z' }) as { ok: true; line: LineRecord }).line;
    l = (applyLineEvent(l, { type: 'RELEASE' }) as { ok: true; line: LineRecord }).line;
    const invA: InvoiceSnapshot = { ...a, lines: [l] };

    // CLOSE on invoice A is refused while its own contest is unanswered.
    const closeA = evaluateGate('CLOSE', invA, computeArrears('v1', [invA]));

    // The buyer can answer it.
    const uphold = applyLineEvent(l, { type: 'UPHOLD' });
    const reject = applyLineEvent(l, { type: 'REJECT' });

    // A later invoice B with a flagged line: once A's contest is answered, short-pay is not held.
    const b = ingestAndMatch('INV-B', '1,TM,alice,dev,CHK-1,1.00,150.00,150.00,,Overrate');
    const answeredA: InvoiceSnapshot = { ...invA, lines: [(uphold as { ok: true; line: LineRecord }).line] };
    const shortB = evaluateGate('SHORT_PAY', b, computeArrears('v1', [answeredA, b]));
    const shortBWhileOpen = evaluateGate('SHORT_PAY', b, computeArrears('v1', [invA, b]));

    expect({ closeA: closeA.allowed, uphold: uphold.ok, reject: reject.ok, shortB: shortB.code }).toEqual({
      closeA: false,
      uphold: true,
      reject: true,
      shortB: null,
    });
    // While it is open, the buyer owes the vendor an answer: that is BUYER_ARREARS, and it clears.
    expect(shortBWhileOpen.code).toBe('BUYER_ARREARS');
  });
});

describe('adversarial: interrupted release recovery', () => {
  it('toErpCsv cannot be produced from the state that survives a release (post-release snapshot)', () => {
    const snap = ingestAndMatch('INV-C', '1,TM,alice,dev,CHK-1,0.25,120.00,30.00,,ok');
    const r = releaseUndisputed(snap, 0, '2026-12-02T10:00:00.000Z');
    const after: InvoiceSnapshot = { ...snap, lines: r.lines };
    expect(() => toErpCsv(r.release, after)).not.toThrow();
  });
});
