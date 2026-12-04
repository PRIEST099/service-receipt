// Adversarial: zero and negative amounts reaching the engine outside the CSV path.
// REV-11: pendingLine and matchInvoice refuse a negative (or non-integer) invoiced amount with a
// RangeError, as mulRate already does for negative inputs (PMI-3). The original version of the
// first test asked for a throw and, in the same test, for a returned line with held >= 0; both
// cannot hold, so it now asserts the throw only (DECISIONS.md REV-11).
import { describe, expect, it } from 'vitest';
import { matchInvoice } from '../../src/core/match';
import { pendingLine } from '../../src/core/lineMachine';
import type { RuleContext } from '../../src/core/types';
import { c, makeCtx, makeLine, makeSow } from '../helpers/builders';

const ctxNoPrior = (over: Partial<RuleContext> = {}): Omit<RuleContext, 'priorLines'> => {
  const { priorLines: _p, ...rest } = makeCtx(over);
  return rest;
};

describe('M1 negative invoiced amounts are not accepted by the core', () => {
  it('pendingLine refuses a negative amount instead of building a line that breaks the invariant', () => {
    expect(() => pendingLine(makeLine({ invoicedCents: c(-96_000) }))).toThrow(RangeError);
  });

  it('a negative line cannot lift the SOW cap for the lines after it: the match refuses it', () => {
    const sow = makeSow({ capCents: c(100_000) });
    const credit = makeLine({ id: 'neg', lineNo: 1, ticketKey: 'CHK-1', invoicedCents: c(-1_000_000) });
    const big = makeLine({ id: 'big', lineNo: 2, ticketKey: 'CHK-1', personKey: 'alice', invoicedCents: c(500_000) });
    expect(() => matchInvoice([credit, big], ctxNoPrior({ sow }))).toThrow(RangeError);
    expect(() => matchInvoice([big, credit], ctxNoPrior({ sow }))).toThrow(/line 1 amount -1000000/);
    // Without the negative line, the big line is over the cap, as it must be.
    const [r] = matchInvoice([big], ctxNoPrior({ sow }));
    expect(r!.verdicts.find((v) => v.rule === 'CAP_OVERRUN')?.status).toBe('PARTIAL');
    expect(r!.disputedCents).toBeGreaterThanOrEqual(400_000);
  });
});
