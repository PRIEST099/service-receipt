// Adversarial review (M1, test-quality lens). Each test here pins a behaviour a review finding
// showed was wrong or unchecked. The tests that only pinned unchecked behaviour (SGR-3 disputed
// on SUPPORTED, the ERP line-id order check) were moved to test/core/lineMachine.test.ts and
// test/core/release.test.ts, and the stricter purity patterns to test/core/purity.test.ts
// (DECISIONS.md REV-16). The three "documents:" tests that pinned the old, wrong behaviour now
// assert the fixed behaviour (REV-3, REV-8, REV-14).
import { describe, expect, it } from 'vitest';
import { computeArrears } from '../../src/core/arrears';
import { evaluateGate } from '../../src/core/gates';
import { applyLineEvent } from '../../src/core/lineMachine';
import { lateEvidence } from '../../src/core/rules/lateEvidence';
import type { InvoiceSnapshot } from '../../src/core/types';
import { c, makeCtx, makeHeader, makeLine, makeLineRecord, makeSnapshot, makeTicket } from '../helpers/builders';

describe('adversarial: line machine', () => {
  // The SHORT_PAY guard used to read only gate.allowed, so a RELEASE decision (always allowed in
  // IN_REVIEW) was accepted as a short-pay approval (REV-8).
  it('SHORT_PAY refuses a RELEASE gate decision and credits nothing while the SHORT_PAY gate refuses', () => {
    const flagged = makeLineRecord({ id: 'l1', state: 'FLAGGED', disputedCents: c(96_000) });
    const snap = makeSnapshot({ lines: [flagged] });
    const arrears = {
      vendorOwes: [],
      buyerOwes: [{ invoiceId: 'inv-oct', invoiceNumber: 'INV-10', periodEnd: '2026-10-31', lineId: 'x', lineNo: 1, since: '2026-11-01T00:00:00.000Z' }],
    };
    expect(evaluateGate('SHORT_PAY', snap, arrears).code).toBe('BUYER_ARREARS');
    const releaseGate = evaluateGate('RELEASE', snap, arrears);
    expect(releaseGate.allowed).toBe(true);
    const r = applyLineEvent(flagged, { type: 'SHORT_PAY', gate: releaseGate });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.refusal.code).toBe('GATE_REFUSED');
  });
});

describe('adversarial: SUBMIT gate and overlapping periods', () => {
  // vendorOwes used to be filtered by `periodEnd < periodStart`, and the period comes from the
  // vendor's own CSV, so moving period_start back one day hid every unanswered flagged line.
  // The gate now orders invoices by the adapter's submittedAt (REV-3).
  it('flagged lines on an earlier invoice still block SUBMIT when the new period overlaps it by one day', () => {
    const october: InvoiceSnapshot = makeSnapshot({
      header: makeHeader({
        invoiceId: 'inv-oct',
        invoiceNumber: 'INV-10',
        periodStart: '2026-10-01',
        periodEnd: '2026-10-31',
        submittedAt: '2026-11-01T09:00:00.000Z',
      }),
      lines: [makeLineRecord({ id: 'oct-1', state: 'FLAGGED', disputedCents: c(96_000) })],
    });
    const honest = makeSnapshot({ state: 'DRAFT', lines: [], header: makeHeader({ periodStart: '2026-11-01' }) });
    const shifted = makeSnapshot({ state: 'DRAFT', lines: [], header: makeHeader({ periodStart: '2026-10-31' }) });
    const arrears = computeArrears('vendor-1', [october]);
    expect(arrears.vendorOwes).toHaveLength(1);
    expect(evaluateGate('SUBMIT', honest, arrears).code).toBe('VENDOR_ARREARS');
    expect(evaluateGate('SUBMIT', shifted, arrears).code).toBe('VENDOR_ARREARS');
  });
});

describe('adversarial: lateEvidence with unparseable instants', () => {
  // The rule used to fail open: NaN > cutoff is false, so an unreadable `created` counted as on time.
  it('a backing worklog whose created instant does not parse counts as late (fails closed)', () => {
    const ctx = makeCtx({
      tickets: {
        'CHK-1': makeTicket({
          worklogs: [{ personKey: 'alice', minutes: 480, started: '2026-11-03T09:00:00.000Z', created: 'not-a-date' }],
        }),
      },
    });
    const v = lateEvidence(makeLine(), ctx);
    expect(v?.status).toBe('PARTIAL');
    expect(v?.atIssueCents).toBe(96_000);
  });

  it('a worklog by the person whose started instant does not parse is treated as backing, not dropped', () => {
    const ctx = makeCtx({
      tickets: {
        'CHK-1': makeTicket({
          worklogs: [{ personKey: 'alice', minutes: 60, started: '??', created: '2026-12-05T09:00:00.000Z' }],
        }),
      },
    });
    const v = lateEvidence(makeLine(), ctx);
    expect(v?.status).toBe('PARTIAL');
    expect(v?.atIssueCents).toBe(12_000);
  });
});
