import { describe, expect, it } from 'vitest';
import { billedTwice } from '../../../src/core/rules/billedTwice';
import type { RuleContext } from '../../../src/core/types';
import { ALL_RULES, c, makeCtx, makeHeader, makeLedgerEntry, makeLine, makeMilestoneLine } from '../../helpers/builders';

const overlapRow = makeLedgerEntry({ periodStart: '2026-10-15', periodEnd: '2026-11-14' });

describe('billedTwice', () => {
  it('fires UNSUPPORTED for the full amount when another invoice paid the same person+ticket in an overlapping period', () => {
    const v = billedTwice(makeLine(), makeCtx({ ledger: [overlapRow] }));
    expect(v?.status).toBe('UNSUPPORTED');
    expect(v?.atIssueCents).toBe(96_000);
    expect(v?.rule).toBe('BILLED_TWICE');
  });

  it('does not fire for an adjacent, non-overlapping earlier period', () => {
    const v = billedTwice(makeLine(), makeCtx({ ledger: [makeLedgerEntry()] })); // 2026-10-01..2026-10-31
    expect(v?.status).toBe('SUPPORTED');
    expect(v?.atIssueCents).toBe(0);
  });

  it('boundary: a ledger period ending on the first day of the invoice period overlaps (inclusive days)', () => {
    const touching = makeLedgerEntry({ periodStart: '2026-10-02', periodEnd: '2026-11-01' });
    expect(billedTwice(makeLine(), makeCtx({ ledger: [touching] }))?.status).toBe('UNSUPPORTED');
    const later = makeLedgerEntry({ periodStart: '2026-11-30', periodEnd: '2026-12-29' });
    expect(billedTwice(makeLine(), makeCtx({ ledger: [later] }))?.status).toBe('UNSUPPORTED');
    const after = makeLedgerEntry({ periodStart: '2026-12-01', periodEnd: '2026-12-31' });
    expect(billedTwice(makeLine(), makeCtx({ ledger: [after] }))?.status).toBe('SUPPORTED');
  });

  it('ignores ledger rows carrying this invoiceId, so a re-import never flags itself', () => {
    const own = makeLedgerEntry({ invoiceId: 'inv-nov', lineId: 'line-1', periodStart: '2026-11-01', periodEnd: '2026-11-30' });
    const v = billedTwice(makeLine(), makeCtx({ ledger: [own] }));
    expect(v?.status).toBe('SUPPORTED');
    // The same row under another invoice id does fire.
    expect(billedTwice(makeLine(), makeCtx({ ledger: [{ ...own, invoiceId: 'inv-other' }] }))?.status).toBe('UNSUPPORTED');
  });

  it('needs the same person and the same ticket (ticket key compared case-insensitively)', () => {
    expect(billedTwice(makeLine(), makeCtx({ ledger: [{ ...overlapRow, personKey: 'bob' }] }))?.status).toBe('SUPPORTED');
    expect(billedTwice(makeLine(), makeCtx({ ledger: [{ ...overlapRow, ticketKey: 'CHK-2' }] }))?.status).toBe('SUPPORTED');
    expect(billedTwice(makeLine(), makeCtx({ ledger: [{ ...overlapRow, ticketKey: 'chk-1' }] }))?.status).toBe('UNSUPPORTED');
    expect(billedTwice(makeLine({ ticketKey: 'chk-1' }), makeCtx({ ledger: [overlapRow] }))?.status).toBe('UNSUPPORTED');
  });

  it('fires for the same milestone in any earlier period, and not for a different milestone', () => {
    const paidMilestone = makeLedgerEntry({
      lineId: 'oct-m1', ticketKey: undefined, personKey: undefined, milestoneId: 'M1',
      periodStart: '2026-06-01', periodEnd: '2026-06-30', paidCents: c(240_000),
    });
    const v = billedTwice(makeMilestoneLine(), makeCtx({ ledger: [paidMilestone] }));
    expect(v?.status).toBe('UNSUPPORTED');
    expect(v?.atIssueCents).toBe(240_000);
    expect(billedTwice(makeMilestoneLine(), makeCtx({ ledger: [{ ...paidMilestone, milestoneId: 'M2' }] }))?.status).toBe('SUPPORTED');
    // A T&M ledger row never matches a milestone line.
    expect(billedTwice(makeMilestoneLine(), makeCtx({ ledger: [overlapRow] }))?.status).toBe('SUPPORTED');
  });

  it('fires for an earlier line of this invoice (lower lineNo) with the same person+ticket', () => {
    const first = makeLine({ id: 'l3', lineNo: 3 });
    const dup = makeLine({ id: 'l5', lineNo: 5 });
    const v = billedTwice(dup, makeCtx({ priorLines: [first] }));
    expect(v?.status).toBe('UNSUPPORTED');
    expect(v?.evidence).toContainEqual(expect.objectContaining({ type: 'ledgerLine', ref: 'l3' }));
    // The lower-numbered line itself is not flagged by a later one.
    expect(billedTwice(first, makeCtx({ priorLines: [dup] }))?.status).toBe('SUPPORTED');
  });

  it('uses lineNo, not match order, when the full invoice line list is supplied', () => {
    const first = makeLine({ id: 'l3', lineNo: 3 });
    const dup = makeLine({ id: 'l5', lineNo: 5 });
    const ctx: RuleContext = makeCtx({ priorLines: [], invoiceLines: [dup, first] });
    expect(billedTwice(dup, ctx)?.status).toBe('UNSUPPORTED');
    expect(billedTwice(first, ctx)?.status).toBe('SUPPORTED');
  });

  it('missing data: a T&M line without person or ticket, or a milestone line without milestone id, is not applicable', () => {
    expect(billedTwice(makeLine({ personKey: undefined }), makeCtx({ ledger: [overlapRow] }))).toBeNull();
    expect(billedTwice(makeLine({ ticketKey: undefined }), makeCtx({ ledger: [overlapRow] }))).toBeNull();
    expect(billedTwice(makeMilestoneLine({ milestoneId: undefined }), makeCtx())).toBeNull();
  });

  it('disabled: returns null when BILLED_TWICE is not enabled, even when it would fire', () => {
    const ctx = makeCtx({ ledger: [overlapRow], enabled: new Set(ALL_RULES.filter((r) => r !== 'BILLED_TWICE')) });
    expect(billedTwice(makeLine(), ctx)).toBeNull();
  });

  it('evidence refs: names the paid ledger line and the ticket', () => {
    const v = billedTwice(makeLine(), makeCtx({ ledger: [overlapRow, { ...overlapRow, lineId: 'sep-line-4', invoiceId: 'inv-sep' }] }));
    expect(v?.evidence.filter((e) => e.type === 'ledgerLine').map((e) => e.ref)).toEqual(['oct-line-1', 'sep-line-4']);
    expect(v?.evidence).toContainEqual(expect.objectContaining({ type: 'ticket', ref: 'CHK-1' }));
    expect(v?.evidence.find((e) => e.ref === 'oct-line-1')?.label).toContain('inv-oct');
  });

  it('period boundaries use the header period, not the line', () => {
    const ctx = makeCtx({ invoice: makeHeader({ periodStart: '2026-11-15', periodEnd: '2026-11-15' }), ledger: [overlapRow] });
    expect(billedTwice(makeLine(), ctx)?.status).toBe('SUPPORTED'); // ledger ends 2026-11-14
  });
});
