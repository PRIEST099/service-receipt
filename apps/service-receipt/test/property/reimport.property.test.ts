// property: re-import is idempotent. Parsing the same invoice again (in any row order) gives
// the same line ids; matching it again gives the same results, also after this invoice's own
// ledger rows exist; releasing again writes no new ledger rows for lines already settled.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MAX_BYTES, MAX_LINES, parseInvoiceCsv, serializeInvoiceCsv } from '../../src/core/csv';
import { addDays, DEMO_FLAGGED, DEMO_TEST_ANCHOR, demoFixture, type DemoFixture } from '../../src/core/fixtures/demo';
import { applyLineEvent, pendingLine } from '../../src/core/lineMachine';
import { matchInvoice } from '../../src/core/match';
import { releaseUndisputed } from '../../src/core/release';
import type { InvoiceLine, InvoiceSnapshot, LedgerEntry, LineRecord, LineResult } from '../../src/core/types';

const RUNS = 25;

/** Anchors from 2025-01-01 to 2030-12-31, so month ends, year ends and leap days all occur. */
const anchorArb = fc.integer({ min: 0, max: 2190 }).map((d) => addDays('2025-01-01', d));

function parse(fx: DemoFixture, csv: string) {
  return parseInvoiceCsv(csv, { maxLines: MAX_LINES, maxBytes: MAX_BYTES, vendorId: fx.vendorId, submittedAt: fx.november.header.submittedAt });
}

function match(fx: DemoFixture, lines: InvoiceLine[], ledger: LedgerEntry[]): LineResult[] {
  return matchInvoice(lines, { invoice: fx.november.header, sow: fx.sow, ledger, tickets: fx.tickets, counts: fx.countsBefore, enabled: fx.enabled });
}

function byLineNo<T extends { lineNo: number }>(xs: readonly T[]): T[] {
  return [...xs].sort((a, b) => a.lineNo - b.lineNo);
}

/** The November invoice matched (MATCHED on every line) from the given lines. */
function matched(fx: DemoFixture, lines: InvoiceLine[], ledger: LedgerEntry[]): InvoiceSnapshot {
  const results = new Map(match(fx, lines, ledger).map((r) => [r.lineId, r]));
  const records = lines.map((l) => {
    const r = applyLineEvent(pendingLine(l), { type: 'MATCHED', result: results.get(l.id)! });
    if (!r.ok) throw new Error(r.refusal.message);
    return r.line;
  });
  return { header: fx.november.header, state: 'IN_REVIEW', lines: records };
}

describe('property: re-import is idempotent', () => {
  it('parsing the serialized invoice again, in any row order, gives the same header and the same id per line', () => {
    fc.assert(
      fc.property(anchorArb, fc.array(fc.nat(), { minLength: 34, maxLength: 34 }), (anchor, keys) => {
        const fx = demoFixture(anchor);
        // Random row order: sort the lines by a random key (index breaks ties).
        const shuffled = fx.november.lines
          .map((l, i) => ({ l, k: keys[i]!, i }))
          .sort((a, b) => a.k - b.k || a.i - b.i)
          .map((x) => x.l);
        const first = parse(fx, serializeInvoiceCsv(fx.november.header, fx.november.lines));
        const again = parse(fx, serializeInvoiceCsv(fx.november.header, shuffled));
        expect(first.skipped).toEqual([]);
        expect(again.skipped).toEqual([]);
        expect(again.header).toEqual(first.header);
        expect(again.header!.invoiceId).toBe(fx.november.header.invoiceId);
        expect(byLineNo(again.lines)).toEqual(byLineNo(first.lines));
        expect(byLineNo(first.lines).map((l) => l.id)).toEqual(fx.november.lines.map((l) => l.id));
      }),
      { numRuns: RUNS },
    );
  });

  it('a row order permutation never changes the set of line ids', () => {
    const fx = demoFixture(DEMO_TEST_ANCHOR);
    const ids = new Set(fx.november.lines.map((l) => l.id));
    fc.assert(
      fc.property(fc.shuffledSubarray(fx.november.lines, { minLength: fx.november.lines.length }), (rows) => {
        const parsed = parse(fx, serializeInvoiceCsv(fx.november.header, rows));
        expect(new Set(parsed.lines.map((l) => l.id))).toEqual(ids);
        expect(parsed.lines).toHaveLength(ids.size);
      }),
      { numRuns: RUNS },
    );
  });

  it("matching the re-imported invoice gives the same results, also once this invoice's own ledger rows exist", () => {
    fc.assert(
      fc.property(anchorArb, (anchor) => {
        const fx = demoFixture(anchor);
        const reparsed = byLineNo(parse(fx, serializeInvoiceCsv(fx.november.header, fx.november.lines)).lines);
        const original = match(fx, fx.november.lines, fx.ledger);
        expect(match(fx, reparsed, fx.ledger)).toEqual(original);

        // Release the clean lines, then import and match the same invoice again.
        const rel = releaseUndisputed(matched(fx, reparsed, fx.ledger), 0, `${addDays(anchor, 1)}T10:00:00.000Z`);
        expect(rel.ledger.length).toBe(30);
        const statuses = (rs: LineResult[]) => rs.map((r) => [r.lineId, r.status, r.disputedCents]);
        expect(statuses(match(fx, reparsed, [...fx.ledger, ...rel.ledger]))).toEqual(statuses(original));
      }),
      { numRuns: RUNS },
    );
  });

  it('releasing again writes no ledger rows for lines already settled, and never pays a line twice', () => {
    const fx = demoFixture(DEMO_TEST_ANCHOR);
    const base = matched(fx, fx.november.lines, fx.ledger);
    const flaggedNos: number[] = Object.values(DEMO_FLAGGED).map((f) => f.lineNo);
    fc.assert(
      fc.property(fc.subarray(flaggedNos), fc.integer({ min: 2, max: 4 }), (conceded, releases) => {
        let snap = base;
        const ledger: LedgerEntry[] = [];
        const settledBefore = new Set<string>();
        for (let seq = 0; seq < releases; seq++) {
          if (seq === 1) {
            // Between releases the buyer concedes some flagged lines, making them payable.
            snap = {
              ...snap,
              lines: snap.lines.map((l): LineRecord => {
                if (!conceded.includes(l.lineNo)) return l;
                const r = applyLineEvent(l, { type: 'CONCEDE' });
                if (!r.ok) throw new Error(r.refusal.message);
                return r.line;
              }),
            };
          }
          const rel = releaseUndisputed(snap, seq, `2026-12-0${seq + 1}T10:00:00.000Z`);
          for (const row of rel.ledger) expect(settledBefore.has(row.lineId), `seq ${seq} line ${row.lineId}`).toBe(false);
          expect(rel.release.lineIds).toEqual(rel.ledger.map((r) => r.lineId));
          ledger.push(...rel.ledger);
          snap = { ...snap, lines: rel.lines };
          for (const l of snap.lines) if (l.state === 'SETTLED') settledBefore.add(l.id);
        }
        // Exactly one ledger row per paid line, and the ledger equals what was released.
        expect(new Set(ledger.map((r) => r.lineId)).size).toBe(ledger.length);
        const paid = ledger.reduce((s, r) => s + r.paidCents, 0);
        expect(paid).toBe(snap.lines.reduce((s, l) => s + l.releasedCents, 0));
        const concededCents = Object.values(DEMO_FLAGGED).filter((f) => conceded.includes(f.lineNo)).reduce((s, f) => s + f.cents, 0);
        expect(paid).toBe(7_728_000 + concededCents);
        for (const l of snap.lines) expect(l.releasedCents).toBeLessThanOrEqual(l.invoicedCents);
      }),
      { numRuns: RUNS },
    );
  });
});
