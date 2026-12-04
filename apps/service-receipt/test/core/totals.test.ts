import { describe, expect, it } from 'vitest';
import { invoiceTotals, lineInvariantHolds } from '../../src/core/totals';
import type { Cents, LineRecord } from '../../src/core/types';
import { c, makeLineRecord, makeSnapshot } from '../helpers/builders';

describe('invoiceTotals', () => {
  it('zero lines: every bucket is 0', () => {
    expect(invoiceTotals(makeSnapshot({ lines: [] }))).toEqual({
      invoicedCents: 0,
      releasedCents: 0,
      heldCents: 0,
      disputedCents: 0,
      creditedCents: 0,
    });
  });

  it('sums each bucket separately over every line', () => {
    const lines = [
      makeLineRecord({ id: 'a', invoicedCents: c(1_000), releasedCents: c(1_000), heldCents: c(0), state: 'SETTLED' }),
      makeLineRecord({ id: 'b', invoicedCents: c(2_000), heldCents: c(2_000), disputedCents: c(500), state: 'FLAGGED' }),
      makeLineRecord({ id: 'c', invoicedCents: c(4_000), releasedCents: c(1_000), heldCents: c(0), creditedCents: c(3_000), state: 'SETTLED' }),
    ];
    expect(invoiceTotals(makeSnapshot({ lines }))).toEqual({
      invoicedCents: 7_000,
      releasedCents: 2_000,
      heldCents: 2_000,
      disputedCents: 500,
      creditedCents: 3_000,
    });
  });

  it('throws rather than lose precision past 2^53', () => {
    const big = Number.MAX_SAFE_INTEGER - 1;
    const lines = [
      makeLineRecord({ id: 'a', invoicedCents: c(big), heldCents: c(big) }),
      makeLineRecord({ id: 'b', invoicedCents: c(big), heldCents: c(big) }),
    ];
    expect(() => invoiceTotals(makeSnapshot({ lines }))).toThrow();
  });
});

describe('lineInvariantHolds', () => {
  const ok = makeLineRecord({ invoicedCents: c(10_000), releasedCents: c(3_000), heldCents: c(5_000), disputedCents: c(5_000), creditedCents: c(2_000) });

  it('holds when released + held + credited = invoiced and 0 <= disputed <= held', () => {
    expect(lineInvariantHolds(ok)).toBe(true);
  });

  it.each<[string, Partial<LineRecord>]>([
    ['buckets do not add up', { heldCents: c(4_999) }],
    ['money appears from nowhere', { releasedCents: c(3_001) }],
    ['disputed exceeds held', { disputedCents: c(5_001) }],
    ['negative disputed', { disputedCents: c(-1) }],
    ['negative held balanced by released', { heldCents: c(-1), releasedCents: c(8_001) }],
    ['negative credited balanced by held', { creditedCents: c(-100), heldCents: c(7_100), disputedCents: c(0) }],
    ['non-integer cents', { heldCents: 4_999.5 as Cents, releasedCents: 3_000.5 as Cents }],
  ])('fails when %s', (_name, over) => {
    expect(lineInvariantHolds({ ...ok, ...over })).toBe(false);
  });

  it('holds for a zero-amount line', () => {
    expect(lineInvariantHolds(makeLineRecord({ invoicedCents: c(0), heldCents: c(0) }))).toBe(true);
  });
});
