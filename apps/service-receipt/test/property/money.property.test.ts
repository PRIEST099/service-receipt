import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { cents, centsToDecimal, formatCents, minutesToHours, mulRate, parseHoursToMinutes, parseMoneyCents } from '../../src/core/money';

const MAX = Number.MAX_SAFE_INTEGER;
const minutesArb = fc.integer({ min: 0, max: 1_000_000 });
const rateArb = fc.integer({ min: 0, max: 10_000_000 });

describe('property: money', () => {
  it('mulRate is an integer equal to exact BigInt round-half-up', () => {
    fc.assert(
      fc.property(minutesArb, rateArb, (m, r) => {
        const got = mulRate(m, cents(r));
        expect(Number.isSafeInteger(got)).toBe(true);
        expect(got).toBe(Number((BigInt(m) * BigInt(r) + 30n) / 60n));
      }),
    );
  });

  it('mulRate is monotone in minutes and in rate', () => {
    fc.assert(
      fc.property(minutesArb, minutesArb, rateArb, rateArb, (m1, m2, r1, r2) => {
        const [mLo, mHi] = m1 <= m2 ? [m1, m2] : [m2, m1];
        const [rLo, rHi] = r1 <= r2 ? [r1, r2] : [r2, r1];
        expect(mulRate(mLo, cents(r1))).toBeLessThanOrEqual(mulRate(mHi, cents(r1)));
        expect(mulRate(m1, cents(rLo))).toBeLessThanOrEqual(mulRate(m1, cents(rHi)));
      }),
    );
  });

  it('mulRate of whole hours is exact', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 10_000 }), rateArb, (h, r) => {
        expect(mulRate(h * 60, cents(r))).toBe(h * r);
      }),
    );
  });

  it('parseMoneyCents(centsToDecimal(c)) = c over the whole safe range', () => {
    fc.assert(
      fc.property(fc.integer({ min: -MAX, max: MAX }), (n) => {
        expect(parseMoneyCents(centsToDecimal(cents(n)))).toBe(n === 0 ? 0 : n);
      }),
    );
  });

  it('parseMoneyCents(formatCents(c)) = c (with $ and thousands commas)', () => {
    fc.assert(
      fc.property(fc.integer({ min: -MAX, max: MAX }), (n) => {
        expect(parseMoneyCents(formatCents(cents(n)))).toBe(n);
      }),
    );
  });

  it('parseHoursToMinutes(minutesToHours(m)) = m', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 100_000_000 }), (m) => {
        expect(parseHoursToMinutes(minutesToHours(m))).toBe(m);
      }),
    );
  });

  it('hours with two decimals round half up exactly once', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 1_000_000 }), fc.integer({ min: 0, max: 99 }), (whole, hundredths) => {
        const text = `${whole}.${String(hundredths).padStart(2, '0')}`;
        const totalHundredths = BigInt(whole) * 100n + BigInt(hundredths);
        // minutes = hundredths * 0.6, half up = floor((6h + 5) / 10)
        expect(parseHoursToMinutes(text)).toBe(Number((totalHundredths * 6n + 5n) / 10n));
      }),
    );
  });

  it('any three-decimal hours string is refused', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 1_000 }), fc.integer({ min: 0, max: 999 }), (whole, frac) => {
        expect(parseHoursToMinutes(`${whole}.${String(frac).padStart(3, '0')}`)).toBeNull();
      }),
    );
  });
});
