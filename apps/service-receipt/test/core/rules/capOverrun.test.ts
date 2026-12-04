import { describe, expect, it } from 'vitest';
import { capOverrun } from '../../../src/core/rules/capOverrun';
import { ALL_RULES, c, makeCtx, makeLedgerEntry, makeLine, makeMilestoneLine, makeSow } from '../../helpers/builders';

const sow = makeSow({ capCents: c(300_000) });
const paid = (cents: number, over = {}) => makeLedgerEntry({ paidCents: c(cents), ...over });

describe('capOverrun', () => {
  it('does not fire while ledger + prior lines + this line stay under the cap', () => {
    const v = capOverrun(makeLine(), makeCtx({ sow, ledger: [paid(100_000)] }));
    expect(v?.status).toBe('SUPPORTED');
    expect(v?.atIssueCents).toBe(0);
  });

  it('boundary: reaching the cap exactly does not fire', () => {
    expect(capOverrun(makeLine(), makeCtx({ sow, ledger: [paid(204_000)] }))?.status).toBe('SUPPORTED');
  });

  it('fires PARTIAL for the excess on the crossing line', () => {
    const v = capOverrun(makeLine(), makeCtx({ sow, ledger: [paid(250_000)] }));
    expect(v?.status).toBe('PARTIAL');
    expect(v?.atIssueCents).toBe(46_000);
    // One cent over.
    expect(capOverrun(makeLine(), makeCtx({ sow, ledger: [paid(204_001)] }))?.atIssueCents).toBe(1);
  });

  it('fires UNSUPPORTED for the full amount on lines after the crossing line', () => {
    const crossing = makeLine({ id: 'l1', lineNo: 1 });
    const v = capOverrun(makeLine({ id: 'l2', lineNo: 2 }), makeCtx({ sow, ledger: [paid(250_000)], priorLines: [crossing] }));
    expect(v?.status).toBe('UNSUPPORTED');
    expect(v?.atIssueCents).toBe(96_000);
  });

  it('boundary: when earlier lines reach the cap exactly, the next line is entirely over', () => {
    const v = capOverrun(makeLine(), makeCtx({ sow, ledger: [paid(204_000)], priorLines: [makeLine({ id: 'l0', lineNo: 0 })] }));
    expect(v?.status).toBe('UNSUPPORTED');
  });

  it('counts milestone lines and prior lines of any kind', () => {
    const v = capOverrun(makeMilestoneLine(), makeCtx({ sow, priorLines: [makeLine()] })); // 96,000 + 240,000
    expect(v?.status).toBe('PARTIAL');
    expect(v?.atIssueCents).toBe(36_000);
  });

  it('ignores ledger rows of this invoice (re-import) and a zero-amount line never crosses', () => {
    expect(capOverrun(makeLine(), makeCtx({ sow, ledger: [paid(250_000, { invoiceId: 'inv-nov' })] }))?.status).toBe('SUPPORTED');
    expect(capOverrun(makeLine({ invoicedCents: c(0), minutes: 0 }), makeCtx({ sow, ledger: [paid(400_000)] }))?.status).toBe(
      'SUPPORTED',
    );
  });

  it('missing data: an empty ledger compares the invoice lines alone', () => {
    expect(capOverrun(makeLine({ invoicedCents: c(300_001) }), makeCtx({ sow }))?.atIssueCents).toBe(1);
  });

  it('disabled: returns null when CAP_OVERRUN is not enabled', () => {
    const ctx = makeCtx({ sow, ledger: [paid(400_000)], enabled: new Set(ALL_RULES.filter((r) => r !== 'CAP_OVERRUN')) });
    expect(capOverrun(makeLine(), ctx)).toBeNull();
  });

  it('evidence refs: the SOW cap and the running total', () => {
    const v = capOverrun(makeLine(), makeCtx({ sow, ledger: [paid(250_000)] }));
    expect(v?.evidence[0]).toEqual({ type: 'sow', ref: 'sow-1#cap', label: 'SOW cap $3,000.00' });
    expect(v?.evidence[1]?.type).toBe('ledgerLine');
    expect(v?.evidence[1]?.label).toContain('$2,500.00');
  });
});
