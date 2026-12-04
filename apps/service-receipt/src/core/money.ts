// Integer-cent money helpers. PURE: integers only, never floats in money paths.
import type { Cents } from './types';

/**
 * Brand an integer as Cents. Throws on a non-integer or a value outside the safe-integer
 * range (the "2^53 guard"). Negative values are allowed here; callers decide whether a
 * negative amount is legal.
 */
export function cents(n: number): Cents {
  if (!Number.isSafeInteger(n)) {
    throw new RangeError(`cents: ${String(n)} is not a safe integer number of cents`);
  }
  // Normalise -0 so that equality checks and formatting never see a signed zero.
  return (n === 0 ? 0 : n) as Cents;
}

/** Sum of integer cents; throws if the result leaves the safe-integer range. */
export function sumCents(values: readonly Cents[]): Cents {
  let total = 0;
  for (const v of values) total = cents(cents(v) + total);
  return cents(total);
}

export function addCents(a: Cents, b: Cents): Cents {
  return cents(cents(a) + cents(b));
}

export function subCents(a: Cents, b: Cents): Cents {
  return cents(cents(a) - cents(b));
}

export function minCents(a: Cents, b: Cents): Cents {
  return cents(Math.min(cents(a), cents(b)));
}

/** floor(x / d) for a non-negative safe integer x and positive integer d, without float division. */
function floorDiv(x: number, d: number): number {
  const r = x % d; // exact for safe integers
  return (x - r) / d; // exact: x - r is a multiple of d
}

/**
 * Billed amount for `minutes` at an hourly rate. Round half up:
 * floor((minutes * rate + 30) / 60), integers only. Throws (2^53 guard) when the
 * intermediate product is not a safe integer or an input is not a non-negative integer.
 */
export function mulRate(minutes: number, rateCentsPerHour: Cents): Cents {
  if (!Number.isSafeInteger(minutes) || minutes < 0) {
    throw new RangeError(`mulRate: minutes ${String(minutes)} is not a non-negative safe integer`);
  }
  if (!Number.isSafeInteger(rateCentsPerHour) || rateCentsPerHour < 0) {
    throw new RangeError(`mulRate: rate ${String(rateCentsPerHour)} is not a non-negative safe integer`);
  }
  const product = minutes * rateCentsPerHour;
  // If the exact product exceeds 2^53 - 1 the float result is >= 2^53 and fails this check.
  if (!Number.isSafeInteger(product) || !Number.isSafeInteger(product + 30)) {
    throw new RangeError(`mulRate: ${minutes} min x ${rateCentsPerHour} c/h exceeds the safe-integer range`);
  }
  return cents(floorDiv(product + 30, 60));
}

const MONEY_RE = /^(-)?\$?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/;

/** Digits string (no sign) to a safe integer, or null when it does not fit. */
function digitsToSafeInt(digits: string): number | null {
  const stripped = digits.replace(/^0+(?=\d)/, '');
  if (stripped.length > 16) return null;
  const n = Number(stripped);
  return Number.isSafeInteger(n) ? n : null;
}

/**
 * Parse a money cell into signed integer cents without floats. Accepts an optional leading
 * '-', an optional '$', thousands commas and at most two decimals ("$1,234.5" -> 123450).
 * Returns null when the cell does not parse (including a decimal comma like "12,50").
 */
export function parseMoneyCents(text: string): number | null {
  const m = MONEY_RE.exec(text.trim());
  if (!m) return null;
  const negative = m[1] === '-';
  const whole = (m[2] ?? '').replace(/,/g, '');
  const frac = (m[3] ?? '').padEnd(2, '0');
  const n = digitsToSafeInt(whole + frac);
  if (n === null) return null;
  if (n === 0) return 0;
  return negative ? -n : n;
}

const HOURS_RE = /^(-)?(\d+)(?:\.(\d{1,2}))?$/;

/**
 * Parse an hours cell (decimal, at most two places, optional leading '-') into signed
 * integer minutes, rounding half up once on the decimal string ("1.25" -> 75, "0.01" -> 1).
 * Returns null when the cell does not parse (three decimals, decimal comma, garbage).
 */
export function parseHoursToMinutes(text: string): number | null {
  const m = HOURS_RE.exec(text.trim());
  if (!m) return null;
  const negative = m[1] === '-';
  // hundredths of an hour, as an integer: "1.25" -> 125
  const hundredths = digitsToSafeInt((m[2] ?? '') + (m[3] ?? '').padEnd(2, '0'));
  if (hundredths === null) return null;
  // minutes = hundredths * 60 / 100 = hundredths * 3 / 5, rounded half up: floor((6h + 5) / 10)
  const scaled = hundredths * 6 + 5;
  if (!Number.isSafeInteger(scaled)) return null;
  const minutes = floorDiv(scaled, 10);
  if (minutes === 0) return 0;
  return negative ? -minutes : minutes;
}

function groupThousands(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function splitCents(value: number): { sign: string; whole: string; frac: string } {
  const v = cents(value);
  const abs = Math.abs(v);
  const frac = abs % 100;
  const whole = (abs - frac) / 100;
  return { sign: v < 0 ? '-' : '', whole: String(whole), frac: String(frac).padStart(2, '0') };
}

/** "$1,234.50"; negative as "-$12.00". Used by receipts and the demo CLI. */
export function formatCents(value: Cents): string {
  const { sign, whole, frac } = splitCents(value);
  return `${sign}$${groupThousands(whole)}.${frac}`;
}

/** Plain decimal for CSV output: 123450 -> "1234.50" (no symbol, no commas). */
export function centsToDecimal(value: Cents): string {
  const { sign, whole, frac } = splitCents(value);
  return `${sign}${whole}.${frac}`;
}

/** Minutes to a decimal hours string with two places: 75 -> "1.25", 20 -> "0.33". */
export function minutesToHours(minutes: number): string {
  if (!Number.isSafeInteger(minutes)) {
    throw new RangeError(`minutesToHours: ${String(minutes)} is not a safe integer`);
  }
  const abs = Math.abs(minutes);
  // hundredths of an hour = minutes * 100 / 60 = minutes * 5 / 3, rounded half up
  const scaled = abs * 10 + 3;
  if (!Number.isSafeInteger(scaled)) {
    throw new RangeError(`minutesToHours: ${minutes} exceeds the safe-integer range`);
  }
  const hundredths = floorDiv(scaled, 6);
  const frac = hundredths % 100;
  const whole = (hundredths - frac) / 100;
  const sign = minutes < 0 && hundredths > 0 ? '-' : '';
  return `${sign}${whole}.${String(frac).padStart(2, '0')}`;
}
