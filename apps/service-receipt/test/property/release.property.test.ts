// Property: ERP total = released; ledger rows written once per release; CLOSE allowed implies
// held = 0.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { computeArrears } from '../../src/core/arrears';
import { evaluateGate } from '../../src/core/gates';
import { applyLineEvent } from '../../src/core/lineMachine';
import { releaseUndisputed, toErpCsv } from '../../src/core/release';
import { invoiceTotals } from '../../src/core/totals';
import type { InvoiceSnapshot, LineEvent, LineRecord, LineState, OpenItem } from '../../src/core/types';
import { c, makeLineRecord, makeSnapshot } from '../helpers/builders';

const RUNS = 300;
const NOW = '2026-12-03T10:00:00.000Z';

/** A line in any matched state whose buckets satisfy the line invariant. */
const lineArb = (i: number): fc.Arbitrary<LineRecord> =>
  fc
    .record({
      state: fc.constantFrom<LineState>('PENDING', 'CLEAN', 'FLAGGED', 'CONTESTED', 'REJECTED', 'SETTLED'),
      released: fc.integer({ min: 0, max: 2_000_000 }),
      held: fc.integer({ min: 0, max: 2_000_000 }),
      credited: fc.integer({ min: 0, max: 2_000_000 }),
      disputedPermille: fc.integer({ min: 0, max: 1000 }),
      description: fc.oneof(fc.string({ maxLength: 20 }), fc.constantFrom('=1+1', '+x', '-y', '@z', 'a,"b"\nc')),
    })
    .map(({ state, released, held, credited, disputedPermille, description }) => {
      const h = state === 'SETTLED' ? 0 : state === 'PENDING' ? released + held + credited : held;
      const r = state === 'PENDING' ? 0 : released;
      const cr = state === 'PENDING' ? 0 : credited;
      const disputed = state === 'CLEAN' || state === 'PENDING' ? 0 : Math.floor((h * disputedPermille) / 1000);
      return makeLineRecord({
        id: `l${i}`,
        lineNo: i + 1,
        state,
        description,
        invoicedCents: c(r + h + cr),
        releasedCents: c(r),
        heldCents: c(h),
        creditedCents: c(cr),
        disputedCents: c(disputed),
      });
    });

const snapArb: fc.Arbitrary<InvoiceSnapshot> = fc
  .integer({ min: 0, max: 10 })
  .chain((n) => fc.tuple(...Array.from({ length: n }, (_, i) => lineArb(i))))
  .map((lines) => makeSnapshot({ lines: lines as LineRecord[] }));

/** RFC 4180 reader for the ERP output. */
function readCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' && text[i + 1] === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i++;
    } else cell += ch;
  }
  return rows;
}

function decimalToCents(s: string): number {
  const m = /^(\d+)\.(\d{2})$/.exec(s);
  if (!m) throw new Error(`not a decimal amount: ${s}`);
  return Number(m[1]) * 100 + Number(m[2]);
}

describe('property: release', () => {
  it('ERP total = released, and every cell is formula-safe', () => {
    fc.assert(
      fc.property(snapArb, fc.nat({ max: 50 }), (snap, seq) => {
        const { release } = releaseUndisputed(snap, seq, NOW);
        const [head, ...rows] = readCsv(toErpCsv(release, snap));
        const amountCol = head!.indexOf('amount');
        expect(rows).toHaveLength(release.lineIds.length);
        const total = rows.reduce((sum, r) => sum + decimalToCents(r[amountCol]!), 0);
        expect(total).toBe(release.releasedCents);
        for (const r of rows) {
          expect(r).toHaveLength(head!.length);
          for (const cell of r) expect(cell).not.toMatch(/^[=+\-@]/);
        }
      }),
      { numRuns: RUNS },
    );
  });

  it('released total = held - disputed summed over releasable lines; released money is conserved', () => {
    fc.assert(
      fc.property(snapArb, (snap) => {
        const { lines, release, ledger } = releaseUndisputed(snap, 0, NOW);
        const expected = snap.lines
          .filter((l) => l.state !== 'PENDING' && l.state !== 'SETTLED' && l.heldCents > l.disputedCents)
          .reduce((s, l) => s + (l.heldCents - l.disputedCents), 0);
        expect(release.releasedCents).toBe(expected);
        const before = invoiceTotals(snap);
        const after = invoiceTotals({ ...snap, lines });
        expect(after.releasedCents - before.releasedCents).toBe(release.releasedCents);
        expect(before.heldCents - after.heldCents).toBe(release.releasedCents);
        expect(after.disputedCents).toBe(before.disputedCents);
        expect(after.creditedCents).toBe(before.creditedCents);
        expect(ledger.reduce((s, e) => s + e.paidCents, 0)).toBe(release.releasedCents);
      }),
      { numRuns: RUNS },
    );
  });

  it('ledger rows are written once: one row per released line, and a repeat release writes none', () => {
    fc.assert(
      fc.property(snapArb, (snap) => {
        const first = releaseUndisputed(snap, 0, NOW);
        expect(first.ledger.map((e) => e.lineId)).toEqual(first.release.lineIds);
        expect(new Set(first.release.lineIds).size).toBe(first.release.lineIds.length);
        for (const e of first.ledger) expect(e.paidCents).toBeGreaterThan(0);
        const second = releaseUndisputed({ ...snap, lines: first.lines }, 1, NOW);
        expect(second.ledger).toEqual([]);
        expect(second.release.releasedCents).toBe(0);
        expect(second.lines).toEqual(first.lines);
      }),
      { numRuns: RUNS },
    );
  });
});

const ANSWERS: readonly LineEvent['type'][] = ['RELEASE', 'CONCEDE', 'CONTEST', 'UPHOLD', 'REJECT', 'ACCEPT_CREDIT'];

describe('property: CLOSE allowed implies held = 0', () => {
  it('whatever the event history, an allowed CLOSE means nothing is held or disputed', () => {
    let allowedRuns = 0;
    fc.assert(
      fc.property(
        snapArb,
        fc.array(fc.record({ index: fc.nat(), type: fc.constantFrom(...ANSWERS), shortPay: fc.boolean() }), { maxLength: 30 }),
        fc.boolean(),
        fc.boolean(),
        (start, events, drain, buyerArrears) => {
          let snap = start;
          for (const e of events) {
            if (snap.lines.length === 0) break;
            const i = e.index % snap.lines.length;
            const ev: LineEvent = e.shortPay
              ? { type: 'SHORT_PAY', gate: { allowed: true, code: null, message: 'ok', blockers: [], gate: 'SHORT_PAY' } }
              : ({ type: e.type } as LineEvent);
            const r = applyLineEvent(snap.lines[i]!, ev);
            if (r.ok) snap = { ...snap, lines: snap.lines.map((l, j) => (j === i ? r.line : l)) };
          }
          if (drain) {
            // Answer everything the buyer's way, then release: most of these runs end closable.
            snap = {
              ...snap,
              lines: snap.lines.map((l) => {
                let cur = l;
                for (const t of ['UPHOLD', 'CONCEDE', 'RELEASE'] as const) {
                  const r = applyLineEvent(cur, { type: t });
                  if (r.ok) cur = r.line;
                }
                return cur;
              }),
            };
          }
          const other: OpenItem[] = buyerArrears
            ? [{ invoiceId: 'inv-oct', invoiceNumber: 'INV-2026-10', periodEnd: '2026-10-31', lineId: 'x', lineNo: 1, since: NOW }]
            : [];
          const own = computeArrears('vendor-1', [snap]);
          const d = evaluateGate('CLOSE', snap, { vendorOwes: own.vendorOwes, buyerOwes: [...own.buyerOwes, ...other] });
          if (d.allowed) {
            allowedRuns++;
            const t = invoiceTotals(snap);
            expect(t.heldCents).toBe(0);
            expect(t.disputedCents).toBe(0);
            expect(t.releasedCents + t.creditedCents).toBe(t.invoicedCents);
            expect(snap.lines.every((l) => l.state === 'SETTLED')).toBe(true);
            expect(buyerArrears).toBe(false);
          } else {
            expect(d.code).not.toBeNull();
          }
        },
      ),
      { numRuns: RUNS },
    );
    expect(allowedRuns).toBeGreaterThan(0); // not vacuous
  });
});
