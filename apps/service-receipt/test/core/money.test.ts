import { describe, expect, it } from 'vitest';
import {
  addCents,
  cents,
  centsToDecimal,
  formatCents,
  minCents,
  minutesToHours,
  mulRate,
  parseHoursToMinutes,
  parseMoneyCents,
  subCents,
  sumCents,
} from '../../src/core/money';
import { c } from '../helpers/builders';

const MAX = Number.MAX_SAFE_INTEGER; // 2^53 - 1

describe('core/money cents and arithmetic', () => {
  it('cents brands safe integers and normalises -0', () => {
    expect(cents(123)).toBe(123);
    expect(cents(-45)).toBe(-45);
    expect(Object.is(cents(-0), 0)).toBe(true);
    expect(cents(MAX)).toBe(MAX);
  });

  it('cents rejects floats, NaN, infinities and values beyond 2^53 - 1 (2^53 guard)', () => {
    expect(() => cents(1.5)).toThrow(RangeError);
    expect(() => cents(Number.NaN)).toThrow(RangeError);
    expect(() => cents(Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(() => cents(2 ** 53)).toThrow(RangeError);
    expect(() => cents(-(2 ** 53))).toThrow(RangeError);
  });

  it('sumCents adds integer cents and refuses a total past 2^53 - 1', () => {
    expect(sumCents([])).toBe(0);
    expect(sumCents([c(100), c(250), c(-50)])).toBe(300);
    expect(sumCents([c(MAX - 1), c(1)])).toBe(MAX);
    expect(() => sumCents([c(MAX), c(1)])).toThrow(RangeError);
    expect(() => sumCents([1.5 as never])).toThrow(RangeError);
  });

  it('addCents, subCents and minCents are exact and guarded', () => {
    expect(addCents(c(7_728_000), c(240_000))).toBe(7_968_000);
    expect(subCents(c(912_000), c(480_000))).toBe(432_000);
    expect(subCents(c(0), c(5))).toBe(-5);
    expect(minCents(c(10), c(3))).toBe(3);
    expect(minCents(c(-1), c(3))).toBe(-1);
    expect(() => addCents(c(MAX), c(1))).toThrow(RangeError);
    expect(() => subCents(c(-MAX), c(1))).toThrow(RangeError);
  });
});

describe('core/money mulRate', () => {
  it('bills whole hours exactly', () => {
    expect(mulRate(480, c(12_000))).toBe(96_000);
    expect(mulRate(60, c(9_000))).toBe(9_000);
  });

  it('zero minutes bills zero, and so does a zero rate', () => {
    expect(mulRate(0, c(12_000))).toBe(0);
    expect(mulRate(0, c(0))).toBe(0);
    expect(mulRate(90, c(0))).toBe(0);
  });

  it('rounds half up: exactly half a cent goes up, just under half goes down', () => {
    // 1 min at 30 c/h = 0.5 c -> 1
    expect(mulRate(1, c(30))).toBe(1);
    // 1 min at 29 c/h = 0.4833 c -> 0
    expect(mulRate(1, c(29))).toBe(0);
    // 1 min at 90 c/h = 1.5 c -> 2
    expect(mulRate(1, c(90))).toBe(2);
    // 20 min at 100 c/h = 33.33 c -> 33; 40 min -> 66.67 -> 67
    expect(mulRate(20, c(100))).toBe(33);
    expect(mulRate(40, c(100))).toBe(67);
    // 7 min at 12,345 c/h = 1440.25 c -> 1440
    expect(mulRate(7, c(12_345))).toBe(1_440);
  });

  it('never returns a float', () => {
    for (let m = 0; m < 200; m += 7) {
      for (const r of [1, 29, 30, 31, 9_999, 12_345]) {
        expect(Number.isInteger(mulRate(m, c(r)))).toBe(true);
      }
    }
  });

  it('agrees with exact BigInt arithmetic up to the edge of the safe range', () => {
    const exact = (m: number, r: number): number => Number((BigInt(m) * BigInt(r) + 30n) / 60n);
    const cases: [number, number][] = [
      [60 * 150_000_000_000_000 + 29, 1],
      [MAX - 30, 1],
      [1_000_000_007, 8_999_999],
      [123_456, 7_777_777_777],
    ];
    for (const [m, r] of cases) expect(mulRate(m, c(r)), `${m} x ${r}`).toBe(exact(m, r));
  });

  it('2^53 guard: throws when minutes x rate leaves the safe-integer range', () => {
    expect(() => mulRate(2 ** 40, c(2 ** 14))).toThrow(RangeError);
    expect(() => mulRate(MAX, c(1))).toThrow(RangeError); // product + 30 is unsafe
    expect(() => mulRate(MAX - 29, c(1))).toThrow(RangeError);
    expect(() => mulRate(1_000_000_000, c(10_000_000))).toThrow(RangeError);
  });

  it('rejects negative, fractional and non-finite inputs', () => {
    expect(() => mulRate(-1, c(100))).toThrow(RangeError);
    expect(() => mulRate(1.5, c(100))).toThrow(RangeError);
    expect(() => mulRate(10, -100 as never)).toThrow(RangeError);
    expect(() => mulRate(10, 1.25 as never)).toThrow(RangeError);
    expect(() => mulRate(Number.NaN, c(100))).toThrow(RangeError);
  });
});

describe('core/money parseMoneyCents', () => {
  it('parses plain, dollar-signed, thousands-separated and one- or two-decimal amounts', () => {
    expect(parseMoneyCents('960')).toBe(96_000);
    expect(parseMoneyCents('960.00')).toBe(96_000);
    expect(parseMoneyCents('$1,234.5')).toBe(123_450);
    expect(parseMoneyCents('$1,234,567.89')).toBe(123_456_789);
    expect(parseMoneyCents('0.07')).toBe(7);
    expect(parseMoneyCents('  $120.00 ')).toBe(12_000);
    expect(parseMoneyCents('007.10')).toBe(710);
  });

  it('parses negatives as signed cents and zero without a sign', () => {
    expect(parseMoneyCents('-12.50')).toBe(-1_250);
    expect(parseMoneyCents('-$1,000')).toBe(-100_000);
    expect(Object.is(parseMoneyCents('-0.00'), 0)).toBe(true);
  });

  it('refuses decimal commas, three decimals, misplaced commas and garbage', () => {
    for (const bad of ['12,50', '1,5', '1.234,56', '1.234', '12.', '.5', '1,23', '12,3456', '$', '', 'abc', '1e3', '+5', '$-5', '0x10', '1 000', '12.5.0']) {
      expect(parseMoneyCents(bad), bad).toBeNull();
    }
  });

  it('refuses amounts past 2^53 - 1 cents instead of rounding them', () => {
    expect(parseMoneyCents('90071992547409.91')).toBe(MAX);
    expect(parseMoneyCents('90071992547409.92')).toBeNull();
    expect(parseMoneyCents('99999999999999999999')).toBeNull();
  });
});

describe('core/money parseHoursToMinutes', () => {
  it('turns decimal hours into minutes, rounding half up once on the decimal string', () => {
    expect(parseHoursToMinutes('8')).toBe(480);
    expect(parseHoursToMinutes('1.25')).toBe(75);
    expect(parseHoursToMinutes('1.5')).toBe(90);
    expect(parseHoursToMinutes('0.01')).toBe(1); // 0.6 min -> 1
    expect(parseHoursToMinutes('0.33')).toBe(20); // 19.8 -> 20
    expect(parseHoursToMinutes('0.07')).toBe(4); // 4.2 -> 4
    expect(parseHoursToMinutes('0.08')).toBe(5); // 4.8 -> 5
    expect(parseHoursToMinutes('0')).toBe(0);
    expect(parseHoursToMinutes(' 2.00 ')).toBe(120);
  });

  it('keeps the sign of negative hours', () => {
    expect(parseHoursToMinutes('-1.5')).toBe(-90);
    expect(Object.is(parseHoursToMinutes('-0'), 0)).toBe(true);
  });

  it('refuses three decimals, decimal commas, separators and garbage', () => {
    for (const bad of ['1.255', '0.125', '1,5', '1,000', '$1', '', '.5', '1.', 'abc', '1e2', '+1', '1:30']) {
      expect(parseHoursToMinutes(bad), bad).toBeNull();
    }
  });
});

describe('core/money formatting', () => {
  it('formatCents groups thousands and shows two decimals', () => {
    expect(formatCents(c(8_640_000))).toBe('$86,400.00');
    expect(formatCents(c(5))).toBe('$0.05');
    expect(formatCents(c(0))).toBe('$0.00');
    expect(formatCents(c(-1_200))).toBe('-$12.00');
    expect(formatCents(c(123_456_789))).toBe('$1,234,567.89');
  });

  it('centsToDecimal writes a plain decimal for CSV', () => {
    expect(centsToDecimal(c(123_450))).toBe('1234.50');
    expect(centsToDecimal(c(7))).toBe('0.07');
    expect(centsToDecimal(c(-7))).toBe('-0.07');
    expect(centsToDecimal(c(MAX))).toBe('90071992547409.91');
  });

  it('formatting refuses non-integer input', () => {
    expect(() => formatCents(1.5 as never)).toThrow(RangeError);
    expect(() => centsToDecimal(Number.NaN as never)).toThrow(RangeError);
  });

  it('minutesToHours writes two places, rounded half up, and parses back to the same minutes', () => {
    expect(minutesToHours(75)).toBe('1.25');
    expect(minutesToHours(20)).toBe('0.33');
    expect(minutesToHours(40)).toBe('0.67');
    expect(minutesToHours(1)).toBe('0.02');
    expect(minutesToHours(0)).toBe('0.00');
    expect(minutesToHours(480)).toBe('8.00');
    expect(minutesToHours(-90)).toBe('-1.50');
    for (let m = 0; m <= 3_000; m++) expect(parseHoursToMinutes(minutesToHours(m))).toBe(m);
    expect(() => minutesToHours(1.5)).toThrow(RangeError);
  });
});
