import { describe, expect, it } from 'vitest';
import { computeArrears } from '../../src/core/arrears';
import { applyLineEvent } from '../../src/core/lineMachine';
import type { InvoiceSnapshot, LineRecord } from '../../src/core/types';
import { c, makeHeader, makeLineRecord, makeSnapshot } from '../helpers/builders';

const OPENED = '2026-11-20T12:00:00.000Z';

function october(lines: LineRecord[], vendorId = 'vendor-1'): InvoiceSnapshot {
  return makeSnapshot({
    header: makeHeader({
      invoiceId: `inv-oct-${vendorId}`,
      vendorId,
      invoiceNumber: 'INV-2026-10',
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
      submittedAt: '2026-11-01T09:00:00.000Z',
    }),
    lines,
  });
}

const flagged = (id: string, lineNo: number) => makeLineRecord({ id, lineNo, state: 'FLAGGED', disputedCents: c(10_000) });
const contested = (id: string, lineNo: number) =>
  makeLineRecord({ id, lineNo, state: 'CONTESTED', disputedCents: c(10_000), contest: { state: 'OPEN', openedAt: OPENED } });

describe('computeArrears', () => {
  it('no invoices: nobody owes anything', () => {
    expect(computeArrears('vendor-1', [])).toEqual({ vendorOwes: [], buyerOwes: [] });
  });

  it('a FLAGGED line is owed by the vendor, since the invoice was submitted', () => {
    const a = computeArrears('vendor-1', [october([flagged('l9', 9)])]);
    expect(a.buyerOwes).toEqual([]);
    expect(a.vendorOwes).toEqual([
      {
        invoiceId: 'inv-oct-vendor-1',
        invoiceNumber: 'INV-2026-10',
        periodEnd: '2026-10-31',
        lineId: 'l9',
        lineNo: 9,
        since: '2026-11-01T09:00:00.000Z',
        invoiceSubmittedAt: '2026-11-01T09:00:00.000Z',
      },
    ]);
  });

  it('a line with an OPEN contest is owed by the buyer, since the contest opened', () => {
    const a = computeArrears('vendor-1', [october([contested('l12', 12)])]);
    expect(a.vendorOwes).toEqual([]);
    expect(a.buyerOwes).toHaveLength(1);
    expect(a.buyerOwes[0]).toMatchObject({ lineId: 'l12', lineNo: 12, since: OPENED, invoiceNumber: 'INV-2026-10' });
  });

  it('a REJECTED line is nobody\'s arrears', () => {
    const rejected = makeLineRecord({
      id: 'r',
      state: 'REJECTED',
      disputedCents: c(10_000),
      contest: { state: 'REJECTED', openedAt: OPENED },
    });
    expect(computeArrears('vendor-1', [october([rejected])])).toEqual({ vendorOwes: [], buyerOwes: [] });
  });

  it('CLEAN, SETTLED and PENDING lines are nobody\'s arrears; an UPHELD contest is not open', () => {
    const lines = [
      makeLineRecord({ id: 'clean', state: 'CLEAN', contest: { state: 'UPHELD', openedAt: OPENED } }),
      makeLineRecord({ id: 'settled', state: 'SETTLED', heldCents: c(0), releasedCents: c(96_000) }),
      makeLineRecord({ id: 'pending', state: 'PENDING' }),
    ];
    expect(computeArrears('vendor-1', [october(lines)])).toEqual({ vendorOwes: [], buyerOwes: [] });
  });

  it('ignores invoices of other vendors', () => {
    const a = computeArrears('vendor-1', [october([flagged('x', 1), contested('y', 2)], 'vendor-2')]);
    expect(a).toEqual({ vendorOwes: [], buyerOwes: [] });
  });

  it('covers every invoice of the vendor without a period filter, in input order', () => {
    const nov = makeSnapshot({ lines: [flagged('n1', 1), contested('n2', 2)] });
    const a = computeArrears('vendor-1', [october([flagged('o9', 9)]), nov]);
    expect(a.vendorOwes.map((i) => i.lineId)).toEqual(['o9', 'n1']);
    expect(a.buyerOwes.map((i) => i.lineId)).toEqual(['n2']);
  });

  it.each(['UPHOLD', 'REJECT'] as const)('buyer arrears clears when the buyer answers with %s', (type) => {
    const line = contested('l12', 12);
    expect(computeArrears('vendor-1', [october([line])]).buyerOwes).toHaveLength(1);
    const r = applyLineEvent(line, { type });
    if (!r.ok) throw new Error(r.refusal.message);
    expect(computeArrears('vendor-1', [october([r.line])])).toEqual({ vendorOwes: [], buyerOwes: [] });
  });

  it.each(['CONTEST', 'CONCEDE', 'ACCEPT_CREDIT'] as const)('vendor arrears clears once the flagged line is answered (%s)', (type) => {
    const r = applyLineEvent(flagged('l9', 9), { type });
    if (!r.ok) throw new Error(r.refusal.message);
    expect(computeArrears('vendor-1', [october([r.line])]).vendorOwes).toEqual([]);
  });
});

describe('computeArrears: stale contests (REV-1)', () => {
  it('an OPEN contest on a SETTLED line (stored data from before REV-1) is nobody\'s arrears', () => {
    const stale = makeLineRecord({
      id: 'l1',
      lineNo: 1,
      state: 'SETTLED',
      heldCents: c(0),
      releasedCents: c(96_000),
      contest: { state: 'OPEN', openedAt: '2026-11-05T10:00:00.000Z' },
    });
    expect(computeArrears('vendor-1', [october([stale])])).toEqual({ vendorOwes: [], buyerOwes: [] });
  });
});
