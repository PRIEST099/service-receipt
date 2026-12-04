import { describe, expect, it } from 'vitest';
import { clip, fromSqlDate, fromSqlDateTime, int, toSqlDateTime } from '../../src/db/sql';

describe('SQL value conversions', () => {
  it('writes UTC instants as DATETIME(3) literals and reads them back exactly', () => {
    const iso = '2026-12-01T09:00:00.123Z';
    expect(toSqlDateTime(iso)).toBe('2026-12-01 09:00:00.123');
    expect(fromSqlDateTime(toSqlDateTime(iso))).toBe(iso);
  });

  it('reads what TiDB returns: no fraction, a long fraction, or already ISO', () => {
    expect(fromSqlDateTime('2026-12-03 09:03:58')).toBe('2026-12-03T09:03:58.000Z');
    expect(fromSqlDateTime('2026-12-03 09:03:58.123456')).toBe('2026-12-03T09:03:58.123Z');
    expect(fromSqlDateTime('2026-12-03T09:03:58.5Z')).toBe('2026-12-03T09:03:58.500Z');
  });

  it('refuses instants that are not UTC rather than shifting them', () => {
    expect(() => toSqlDateTime('2026-12-01T09:00:00+01:00')).toThrow(RangeError);
    expect(() => fromSqlDateTime('yesterday')).toThrow(RangeError);
  });

  it('reads DATE with or without a time part', () => {
    expect(fromSqlDate('2026-11-30')).toBe('2026-11-30');
    expect(fromSqlDate('2026-11-30 00:00:00')).toBe('2026-11-30');
  });

  it('reads BIGINT as number or numeric string and never rounds', () => {
    expect(int(8_640_000)).toBe(8_640_000);
    expect(int('8640000')).toBe(8_640_000);
    expect(() => int('3458764513820540929')).toThrow(RangeError);
    expect(() => int(1.5)).toThrow(RangeError);
  });

  it('clips to a VARCHAR length without splitting a surrogate pair', () => {
    expect(clip('ab😀', 3)).toBe('ab');
    expect(clip('abc', 5)).toBe('abc');
  });
});
