// The narrow SQL surface the repo uses, and the value conversions between JSON rows and core types.
// Forge SQL (TiDB) returns dates as strings without a zone and BIGINT as JSON numbers, so every
// read goes through these helpers. No @forge/* import: the Forge binding is src/db/forgeSql.ts and
// the offline tests use test/fakes/sqlFake.ts.
import type { IsoDate, IsoInstant } from '../core/types';

export type SqlValue = string | number | null;
export type SqlRow = Record<string, unknown>;

export interface SqlPort {
  /** SELECT: the rows. */
  query(sql: string, params?: readonly SqlValue[]): Promise<SqlRow[]>;
  /** INSERT/UPDATE/DELETE: the affected row count (Forge SQL reports it; the spikes saw `affectedRows: 1`). */
  exec(sql: string, params?: readonly SqlValue[]): Promise<number>;
}

/** 'YYYY-MM-DDTHH:MM:SS.mmmZ' -> 'YYYY-MM-DD HH:MM:SS.mmm' (DATETIME(3) literal, UTC by convention). */
export function toSqlDateTime(iso: IsoInstant): string {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(?:\.(\d{1,3})\d*)?Z$/.exec(iso);
  if (!m) throw new RangeError(`toSqlDateTime: "${iso}" is not a UTC instant`);
  return `${m[1]} ${m[2]}.${(m[3] ?? '').padEnd(3, '0')}`;
}

/** A DATETIME read back ('YYYY-MM-DD HH:MM:SS[.fff]', or already ISO) -> ISO instant with 'Z'. */
export function fromSqlDateTime(v: unknown): IsoInstant {
  if (typeof v !== 'string') throw new TypeError(`fromSqlDateTime: expected a string, got ${typeof v}`);
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?Z?$/.exec(v.trim());
  if (!m) throw new RangeError(`fromSqlDateTime: "${v}" is not a DATETIME`);
  return `${m[1]}T${m[2]}.${(m[3] ?? '').slice(0, 3).padEnd(3, '0')}Z`;
}

export function fromSqlDateTimeOrNull(v: unknown): IsoInstant | null {
  return v === null || v === undefined ? null : fromSqlDateTime(v);
}

/** DATE read back -> 'YYYY-MM-DD' (tolerates a trailing time part). */
export function fromSqlDate(v: unknown): IsoDate {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(v)) throw new RangeError(`fromSqlDate: "${String(v)}" is not a DATE`);
  return v.slice(0, 10);
}

/** BIGINT/INT read back (number or numeric string) -> safe integer. Throws instead of rounding. */
export function int(v: unknown): number {
  const n = typeof v === 'string' && /^-?\d+$/.test(v) ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isSafeInteger(n)) throw new RangeError(`int: ${String(v)} is not a safe integer`);
  return n;
}

export function intOrUndef(v: unknown): number | undefined {
  return v === null || v === undefined ? undefined : int(v);
}

export function strOrUndef(v: unknown): string | undefined {
  return v === null || v === undefined ? undefined : String(v);
}

export function bool(v: unknown): boolean {
  return v === 1 || v === true || v === '1';
}

/** `?, ?, ?` for n parameters. */
export function marks(n: number): string {
  return Array.from({ length: n }, () => '?').join(', ');
}

export function parseJson<T>(v: unknown, fallback: T): T {
  if (typeof v !== 'string' || v === '') return fallback;
  try {
    return JSON.parse(v) as T;
  } catch {
    return fallback;
  }
}

/** Cut to `max` UTF-16 units without splitting a surrogate pair (VARCHAR limits, PMI-15). */
export function clip(s: string, max: number): string {
  if (s.length <= max) return s;
  let cut = s.slice(0, max);
  if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1);
  return cut;
}
