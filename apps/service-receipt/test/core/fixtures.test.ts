// core/fixtures: demoFixture(anchor) is deterministic, its ids are stable, and its data is the
// judge path's data: 34 lines, $86,400, exactly lines 9, 17, 30 and 34 flagged.
import { describe, expect, it } from 'vitest';
import { serializeInvoiceCsv, parseInvoiceCsv, MAX_BYTES, MAX_LINES } from '../../src/core/csv';
import { findCounterEvidence } from '../../src/core/fairpay';
import {
  addDays,
  DEMO_FLAGGED,
  DEMO_INVOICED_CENTS,
  DEMO_LINE_COUNT,
  DEMO_TEST_ANCHOR,
  demoFixture,
  type DemoFixture,
} from '../../src/core/fixtures/demo';
import { invoiceId, stableLineId } from '../../src/core/ids';
import { matchInvoice } from '../../src/core/match';
import { mulRate } from '../../src/core/money';
import { defaultEnabledRules } from '../../src/core/rules/index';
import { lineInvariantHolds } from '../../src/core/totals';
import type { LineResult, RuleId } from '../../src/core/types';

const OTHER_ANCHORS = ['2027-01-01', '2028-02-29', '2026-03-01', '2030-12-31'];

function matchNovember(fx: DemoFixture, counts = fx.countsBefore): LineResult[] {
  return matchInvoice(fx.november.lines, {
    invoice: fx.november.header,
    sow: fx.sow,
    ledger: fx.ledger,
    tickets: fx.tickets,
    counts,
    enabled: fx.enabled,
  });
}

function objections(r: LineResult): RuleId[] {
  return r.verdicts.filter((v) => v.status !== 'SUPPORTED').map((v) => v.rule).sort();
}

const fx = demoFixture(DEMO_TEST_ANCHOR);

describe('core/fixtures: determinism and ids', () => {
  it('the same anchor gives a deep-equal fixture', () => {
    expect(demoFixture(DEMO_TEST_ANCHOR)).toEqual(fx);
  });

  it('two calls do not share mutable state (mutating one leaves the next untouched)', () => {
    const a = demoFixture(DEMO_TEST_ANCHOR);
    a.november.lines[0]!.description = 'changed';
    a.tickets['CHK-101']!.footprints.length = 0;
    a.cast[0]!.displayName = 'changed';
    expect(demoFixture(DEMO_TEST_ANCHOR)).toEqual(fx);
  });

  it('invoice ids are invoiceId(vendor, number) and line ids are stableLineId(header, line, 0)', () => {
    expect(fx.november.header.invoiceId).toBe(invoiceId(fx.vendorId, fx.november.header.invoiceNumber));
    expect(fx.october.header.invoiceId).toBe(invoiceId(fx.vendorId, fx.october.header.invoiceNumber));
    for (const l of fx.november.lines) {
      const { id, ...rest } = l;
      expect(id).toBe(stableLineId(fx.november.header, rest, 0));
    }
    for (const l of fx.october.lines) {
      expect(l.id).toBe(
        stableLineId(fx.october.header, { lineNo: l.lineNo, kind: l.kind, personKey: l.personKey, role: l.role, ticketKey: l.ticketKey, minutes: l.minutes, rateCents: l.rateCents, invoicedCents: l.invoicedCents, description: l.description }, 0),
      );
    }
  });

  it('every id is unique, and the two invoices have different ids and numbers', () => {
    const ids = [...fx.november.lines, ...fx.october.lines].map((l) => l.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(fx.november.header.invoiceId).not.toBe(fx.october.header.invoiceId);
    expect(fx.november.header.invoiceNumber).not.toBe(fx.october.header.invoiceNumber);
  });

  it('invoice numbers name the period end; another anchor gives other ids', () => {
    expect(fx.november.header.invoiceNumber).toBe('BL-20261130');
    expect(fx.october.header.invoiceNumber).toBe('BL-20261115');
    const other = demoFixture('2027-01-31');
    expect(other.november.header.invoiceId).not.toBe(fx.november.header.invoiceId);
    expect(other.november.lines[0]!.id).not.toBe(fx.november.lines[0]!.id);
  });

  it('rejects an anchor that is not a calendar day', () => {
    for (const bad of ['2026-11-31', '2026-02-29', '26-11-30', '2026-13-01', '2026-11-30T00:00:00Z', '']) {
      expect(() => demoFixture(bad), bad).toThrow();
    }
    expect(() => demoFixture('2028-02-29')).not.toThrow();
  });
});

describe('core/fixtures: dates', () => {
  it('addDays crosses month, year and leap-day boundaries', () => {
    expect(addDays('2026-11-30', -29)).toBe('2026-11-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2027-02-28', 1)).toBe('2027-03-01');
    expect(addDays('2100-03-01', -1)).toBe('2100-02-28');
    expect(addDays('2000-03-01', -1)).toBe('2000-02-29');
    expect(addDays('2026-11-30', 0)).toBe('2026-11-30');
  });

  it('at the test anchor the periods are November and a mid-October cycle', () => {
    expect([fx.november.header.periodStart, fx.november.header.periodEnd]).toEqual(['2026-11-01', '2026-11-30']);
    expect([fx.october.header.periodStart, fx.october.header.periodEnd]).toEqual(['2026-10-16', '2026-11-15']);
    expect(fx.november.header.submittedAt).toBe('2026-12-01T09:00:00.000Z');
  });

  it.each([DEMO_TEST_ANCHOR, ...OTHER_ANCHORS])('date rule at %s: November = [a-29, a], October = [a-45, a-15], overlapping', (anchor) => {
    const f = demoFixture(anchor);
    const n = f.november.header;
    const o = f.october.header;
    expect([n.periodStart, n.periodEnd]).toEqual([addDays(anchor, -29), anchor]);
    expect([o.periodStart, o.periodEnd]).toEqual([addDays(anchor, -45), addDays(anchor, -15)]);
    // D-014: the October period overlaps November (ISO dates compare as strings).
    expect(o.periodStart < n.periodStart && n.periodStart <= o.periodEnd && o.periodEnd < n.periodEnd).toBe(true);
    // October was submitted (and contested) before November was submitted.
    expect(o.submittedAt < n.submittedAt).toBe(true);
  });

  it('every November worklog starts inside the November period and is created the same day, before submission', () => {
    const n = fx.november.header;
    for (const l of fx.november.lines) {
      if (!l.ticketKey) continue;
      for (const w of fx.tickets[l.ticketKey]!.worklogs.filter((x) => x.personKey === l.personKey)) {
        const day = w.started.slice(0, 10);
        expect(day >= n.periodStart && day <= n.periodEnd, `${l.ticketKey} ${w.started}`).toBe(true);
        expect(w.created.slice(0, 10)).toBe(day);
        expect(w.created < n.submittedAt).toBe(true);
      }
    }
  });
});

describe('core/fixtures: November invoice', () => {
  it('has 34 lines numbered 1..34 totalling $86,400', () => {
    expect(fx.november.lines).toHaveLength(DEMO_LINE_COUNT);
    expect(fx.november.lines.map((l) => l.lineNo)).toEqual(Array.from({ length: 34 }, (_, i) => i + 1));
    expect(fx.november.lines.reduce((s, l) => s + l.invoicedCents, 0)).toBe(DEMO_INVOICED_CENTS);
  });

  it('the four flagged lines carry the scripted amounts; the other 30 total $77,280', () => {
    const flaggedNos = new Set<number>(Object.values(DEMO_FLAGGED).map((f) => f.lineNo));
    for (const f of Object.values(DEMO_FLAGGED)) expect(fx.november.lines[f.lineNo - 1]!.invoicedCents).toBe(f.cents);
    const clean = fx.november.lines.filter((l) => !flaggedNos.has(l.lineNo));
    expect(clean).toHaveLength(30);
    expect(clean.reduce((s, l) => s + l.invoicedCents, 0)).toBe(7_728_000);
  });

  it('every T&M line bills exactly mulRate(minutes, card rate) for a rostered person in the role', () => {
    for (const l of fx.november.lines.filter((x) => x.kind === 'TM')) {
      const card = fx.sow.rates[l.role!];
      expect(card, `line ${l.lineNo}`).toBeDefined();
      expect(l.rateCents).toBe(card);
      expect(l.invoicedCents).toBe(mulRate(l.minutes!, l.rateCents!));
      expect(fx.sow.roster.some((r) => r.personKey === l.personKey && r.role === l.role)).toBe(true);
      expect(fx.cast.some((p) => p.personKey === l.personKey && p.role === l.role)).toBe(true);
    }
  });

  it('person+ticket pairs are unique within November, and only line 17 shares one with an October ledger row', () => {
    const pairs = fx.november.lines.filter((l) => l.ticketKey).map((l) => `${l.personKey}|${l.ticketKey}`);
    expect(new Set(pairs).size).toBe(pairs.length);
    const ledgerPairs = new Set(fx.ledger.map((r) => `${r.personKey}|${r.ticketKey}`));
    const shared = fx.november.lines.filter((l) => ledgerPairs.has(`${l.personKey}|${l.ticketKey}`)).map((l) => l.lineNo);
    expect(shared).toEqual([DEMO_FLAGGED.billedTwice.lineNo]);
  });

  it('line 34 is the only milestone line and bills the milestone fee', () => {
    const ms = fx.november.lines.filter((l) => l.kind === 'MILESTONE');
    expect(ms.map((l) => l.lineNo)).toEqual([34]);
    const milestone = fx.sow.milestones.find((m) => m.id === ms[0]!.milestoneId)!;
    expect(milestone.feeCents).toBe(ms[0]!.invoicedCents);
  });

  it('serializes to a CSV that parses back with no skipped rows, the same header and the same ids', () => {
    const csv = serializeInvoiceCsv(fx.november.header, fx.november.lines);
    const parsed = parseInvoiceCsv(csv, { maxLines: MAX_LINES, maxBytes: MAX_BYTES, vendorId: fx.vendorId, submittedAt: fx.november.header.submittedAt });
    expect(parsed.skipped).toEqual([]);
    expect(parsed.warnings).toEqual([]);
    expect(parsed.header).toEqual(fx.november.header);
    expect(parsed.lines).toEqual(fx.november.lines);
  });
});

describe('core/fixtures: SOW, cast and evidence', () => {
  it('cast members have unique keys and aliases, and each is on the roster for the whole period', () => {
    expect(new Set(fx.cast.map((p) => p.personKey)).size).toBe(fx.cast.length);
    expect(new Set(fx.cast.map((p) => p.alias)).size).toBe(fx.cast.length);
    for (const p of fx.cast) {
      const r = fx.sow.roster.find((x) => x.personKey === p.personKey)!;
      expect(r.activeFrom <= fx.october.header.periodStart).toBe(true);
      expect(r.activeTo).toBeUndefined();
    }
  });

  it('the milestone fails at 8 open Sev-1 bugs and passes at 5 (<= 5)', () => {
    const m = fx.sow.milestones[0]!;
    expect([m.comparator, m.threshold]).toEqual(['<=', 5]);
    expect(fx.countsBefore[m.id]).toBe(8);
    expect(fx.countsAfter[m.id]).toBe(5);
    expect(fx.sev1Bugs).toHaveLength(8);
  });

  it('scope covers the in-scope epics only; line 30 sits in the out-of-scope epic', () => {
    expect(fx.sow.scope.epics).toEqual(fx.epics.filter((e) => e.inScope).map((e) => e.key));
    const t30 = fx.tickets[fx.november.lines[29]!.ticketKey!]!;
    expect(fx.sow.scope.epics).not.toContain(t30.epicKey);
    expect(fx.sow.scope.projects).toContain(t30.projectKey);
  });

  it('enables every rule except ACCEPTED_BEFORE_PERIOD', () => {
    expect(fx.enabled).toEqual(defaultEnabledRules(false));
    expect(fx.enabled.has('ACCEPTED_BEFORE_PERIOD')).toBe(false);
    expect(fx.enabled.size).toBe(8);
  });

  it('the cap leaves ample room for both invoices', () => {
    const paid = fx.ledger.reduce((s, r) => s + r.paidCents, 0);
    expect(paid + 2 * DEMO_INVOICED_CENTS).toBeLessThan(fx.sow.capCents);
  });
});

describe('core/fixtures: October invoice', () => {
  it('is in review with exactly one OPEN contest, and every other line is settled in full', () => {
    expect(fx.october.state).toBe('IN_REVIEW');
    const open = fx.october.lines.filter((l) => l.contest?.state === 'OPEN');
    expect(open).toHaveLength(1);
    expect(open[0]!.state).toBe('CONTESTED');
    expect(open[0]!.disputedCents).toBe(open[0]!.invoicedCents);
    for (const l of fx.october.lines.filter((x) => x !== open[0])) {
      expect(l.state).toBe('SETTLED');
      expect(l.releasedCents).toBe(l.invoicedCents);
      expect(l.contest).toBeUndefined();
    }
    for (const l of fx.october.lines) expect(lineInvariantHolds(l)).toBe(true);
    expect(fx.october.lines.some((l) => l.state === 'FLAGGED')).toBe(false); // no vendor arrears
  });

  it('the ledger has one row per released October line, paid what was released, over the October period', () => {
    const released = fx.october.lines.filter((l) => l.releasedCents > 0);
    expect(fx.ledger).toHaveLength(released.length);
    for (const l of released) {
      const row = fx.ledger.find((r) => r.lineId === l.id)!;
      expect(row).toMatchObject({
        invoiceId: fx.october.header.invoiceId,
        ticketKey: l.ticketKey,
        personKey: l.personKey,
        periodStart: fx.october.header.periodStart,
        periodEnd: fx.october.header.periodEnd,
        paidCents: l.releasedCents,
      });
    }
  });
});

describe.each([DEMO_TEST_ANCHOR, ...OTHER_ANCHORS])('core/fixtures: matching at anchor %s under defaultEnabledRules(false)', (anchor) => {
  it('flags exactly lines 9, 17, 30 and 34, each by its one rule and for its full amount; 30 lines are clean', () => {
    const f = demoFixture(anchor);
    const results = matchNovember(f);
    const byNo = new Map(f.november.lines.map((l, i) => [l.lineNo, results[i]!]));
    const flagged = [...byNo].filter(([, r]) => r.status !== 'SUPPORTED').map(([n]) => n);
    expect(flagged).toEqual([9, 17, 30, 34]);
    for (const fl of Object.values(DEMO_FLAGGED)) {
      expect(objections(byNo.get(fl.lineNo)!)).toEqual([fl.rule]);
      expect(byNo.get(fl.lineNo)!.disputedCents).toBe(fl.cents);
    }
    expect(results.reduce((s, r) => s + r.disputedCents, 0)).toBe(912_000);
  });

  it('with the post-fix count only line 34 changes (to clean)', () => {
    const f = demoFixture(anchor);
    const after = matchNovember(f, f.countsAfter);
    expect(after.filter((r) => r.status !== 'SUPPORTED').map((r) => f.november.lines.find((l) => l.id === r.lineId)!.lineNo)).toEqual([9, 17, 30]);
  });

  it('Fair-Pay finds counter-evidence for line 9 and none for line 17', () => {
    const f = demoFixture(anchor);
    const results = matchNovember(f);
    const items = (n: number) => findCounterEvidence(f.november.lines[n - 1]!, results[n - 1]!.verdicts, f.counterEvidence);
    expect(items(9).length).toBeGreaterThanOrEqual(1);
    expect(items(9).every((i) => i.source === 'jira' && i.state === 'OPEN')).toBe(true);
    expect(items(17)).toEqual([]);
  });
});
