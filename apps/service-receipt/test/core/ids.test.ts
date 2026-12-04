import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { fairPayItemId, hashId, invoiceId, releaseId, sha256Hex, stableLineId } from '../../src/core/ids';
import { makeHeader, makeLine, makeMilestoneLine } from '../helpers/builders';

const HEX20 = /^[0-9a-f]{20}$/;
const sha = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex');

function lineBody(over: Parameters<typeof makeLine>[0] = {}) {
  const { id: _id, ...rest } = makeLine(over);
  return rest;
}

describe('core/ids sha256Hex and hashId', () => {
  it('sha256Hex matches the published test vectors', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('hashes UTF-8 text', () => {
    expect(sha256Hex('café')).toBe(sha('café'));
  });

  it('hashId is the first 20 hex of sha256(parts joined by |) by default', () => {
    expect(hashId(['a', 'b', 'c'])).toBe(sha('a|b|c').slice(0, 20));
    expect(hashId(['a', 'b'], 40)).toBe(sha('a|b').slice(0, 40));
    expect(hashId(['x'], 64)).toBe(sha('x'));
  });

  it('hashId does not collide when a part contains the separator', () => {
    expect(hashId(['a|b', 'c'])).not.toBe(hashId(['a', 'b|c']));
    expect(hashId(['a\\', 'b'])).not.toBe(hashId(['a', '\\b']));
  });

  it('hashId rejects an impossible length', () => {
    expect(() => hashId(['a'], 0)).toThrow(RangeError);
    expect(() => hashId(['a'], 65)).toThrow(RangeError);
    expect(() => hashId(['a'], 2.5)).toThrow(RangeError);
  });
});

describe('core/ids invoiceId', () => {
  it('is sha256(vendor|number) first 20 hex', () => {
    expect(invoiceId('vendor-1', 'INV-2026-11')).toBe(sha('vendor-1|INV-2026-11').slice(0, 20));
    expect(invoiceId('vendor-1', 'INV-2026-11')).toMatch(HEX20);
  });

  it('trims and upper-cases the invoice number (key case and whitespace)', () => {
    const id = invoiceId('vendor-1', 'INV-2026-11');
    expect(invoiceId('vendor-1', '  inv-2026-11 ')).toBe(id);
    expect(invoiceId('vendor-1', 'Inv-2026-11\t')).toBe(id);
  });

  it('separates vendors and numbers', () => {
    expect(invoiceId('vendor-2', 'INV-2026-11')).not.toBe(invoiceId('vendor-1', 'INV-2026-11'));
    expect(invoiceId('vendor-1', 'INV-2026-10')).not.toBe(invoiceId('vendor-1', 'INV-2026-11'));
  });
});

describe('core/ids stableLineId', () => {
  const h = makeHeader();

  it('is sha256(vendor|invoiceNumber|kind|person|ticket|milestone|occurrence) first 20 hex', () => {
    expect(stableLineId(h, lineBody(), 0)).toBe(sha('vendor-1|INV-2026-11|TM|alice|CHK-1||0').slice(0, 20));
    const { id: _id, ...m } = makeMilestoneLine();
    expect(stableLineId(h, m, 0)).toBe(sha('vendor-1|INV-2026-11|MILESTONE|||M1|0').slice(0, 20));
  });

  it('is stable across runs: a hard-coded value never changes', () => {
    // Pinned so that a change to the id formula breaks re-import idempotency loudly.
    expect(stableLineId(h, lineBody(), 0)).toBe('d1255733b97e45006736');
    expect(invoiceId('vendor-1', 'INV-2026-11')).toBe('dca6b78d502ee37b5d2e');
  });

  it('ignores ticket key case, invoice number case and surrounding whitespace', () => {
    const id = stableLineId(h, lineBody(), 0);
    expect(stableLineId(makeHeader({ invoiceNumber: ' inv-2026-11 ' }), lineBody({ ticketKey: ' chk-1 ' }), 0)).toBe(id);
    expect(stableLineId(h, lineBody({ personKey: ' alice ' }), 0)).toBe(id);
  });

  it('ignores fields outside the identity (hours, rate, amount, description, line number, role)', () => {
    const id = stableLineId(h, lineBody(), 0);
    expect(stableLineId(h, lineBody({ minutes: 60, description: 'other', lineNo: 9, role: 'qa' }), 0)).toBe(id);
  });

  it('occurrence separates otherwise identical rows', () => {
    const ids = [0, 1, 2].map((o) => stableLineId(h, lineBody(), o));
    expect(new Set(ids).size).toBe(3);
    for (const id of ids) expect(id).toMatch(HEX20);
  });

  it('person, ticket, milestone, kind, vendor and number each change the id', () => {
    const id = stableLineId(h, lineBody(), 0);
    expect(stableLineId(h, lineBody({ personKey: 'bob' }), 0)).not.toBe(id);
    expect(stableLineId(h, lineBody({ ticketKey: 'CHK-2' }), 0)).not.toBe(id);
    expect(stableLineId(h, lineBody({ milestoneId: 'M1' }), 0)).not.toBe(id);
    expect(stableLineId(h, lineBody({ kind: 'MILESTONE' }), 0)).not.toBe(id);
    expect(stableLineId(makeHeader({ vendorId: 'vendor-2' }), lineBody(), 0)).not.toBe(id);
    expect(stableLineId(makeHeader({ invoiceNumber: 'INV-2026-12' }), lineBody(), 0)).not.toBe(id);
  });

  it('does not depend on header fields outside the identity', () => {
    const id = stableLineId(h, lineBody(), 0);
    expect(stableLineId(makeHeader({ invoiceId: 'x', periodStart: '2026-10-01', submittedAt: '2027-01-01T00:00:00.000Z' }), lineBody(), 0)).toBe(id);
  });

  it('rejects a negative or fractional occurrence', () => {
    expect(() => stableLineId(h, lineBody(), -1)).toThrow(RangeError);
    expect(() => stableLineId(h, lineBody(), 0.5)).toThrow(RangeError);
  });
});

describe('core/ids releaseId and fairPayItemId', () => {
  it('releaseId is sha256(invoiceId|seq) and differs per seq', () => {
    expect(releaseId('abc', 0)).toBe(sha('abc|0').slice(0, 20));
    expect(releaseId('abc', 1)).not.toBe(releaseId('abc', 0));
    expect(() => releaseId('abc', -1)).toThrow(RangeError);
  });

  it('fairPayItemId is sha256(lineId|kind|ref): same evidence from graph and Jira is one id', () => {
    const a = fairPayItemId('line-9', 'COMMENTED_ON_SIBLING', 'CHK-7');
    expect(a).toBe(sha('line-9|COMMENTED_ON_SIBLING|CHK-7').slice(0, 20));
    expect(fairPayItemId('line-9', 'COMMENTED_ON_SIBLING', 'CHK-7')).toBe(a);
    expect(fairPayItemId('line-9', 'MENTIONED_ON_TICKET', 'CHK-7')).not.toBe(a);
    expect(fairPayItemId('line-10', 'COMMENTED_ON_SIBLING', 'CHK-7')).not.toBe(a);
  });
});
