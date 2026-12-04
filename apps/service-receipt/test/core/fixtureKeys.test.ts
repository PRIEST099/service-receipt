// demoFixture with a live-site key mapping (DECISIONS.md M3-1): the seeder records which real key each
// logical key became, and the mapped fixture must give exactly the same verdicts as the logical one.
import { describe, expect, it } from 'vitest';
import { demoFixture, demoLogicalKeys, SEV1_LABEL } from '../../src/core/fixtures/demo';
import { matchInvoice } from '../../src/core/match';
import type { DemoFixture } from '../../src/core/fixtures/demo';

const ANCHOR = '2026-11-30';

/** A site where the project is SRCK and issues were numbered in creation order from 57. */
function liveKeys() {
  const k0 = demoLogicalKeys();
  const order = [...k0.epics, ...k0.tickets, ...k0.octoberTickets, ...k0.sev1Bugs];
  const map = new Map(order.map((k, i) => [k, `SRCK-${57 + i}`]));
  return { project: 'SRCK', key: (k: string) => map.get(k) ?? `UNMAPPED-${k}` };
}

function flagged(fx: DemoFixture) {
  const results = matchInvoice(fx.november.lines, {
    invoice: fx.november.header, sow: fx.sow, ledger: fx.ledger, tickets: fx.tickets, counts: fx.countsBefore, enabled: fx.enabled,
  });
  const byId = new Map(fx.november.lines.map((l) => [l.id, l.lineNo]));
  return results.filter((r) => r.status !== 'SUPPORTED').map((r) => ({ lineNo: byId.get(r.lineId), status: r.status, cents: r.disputedCents, rules: r.verdicts.filter((v) => v.status !== 'SUPPORTED').map((v) => v.rule) }));
}

describe('demoFixture with live keys', () => {
  it('lists 3 epics, 33 November tickets, 11 October tickets and 8 critical bugs to create', () => {
    const k = demoLogicalKeys();
    expect([k.epics.length, k.tickets.length, k.octoberTickets.length, k.sev1Bugs.length]).toEqual([3, 33, 11, 8]);
  });

  it('gives the same verdicts, lines and money as the logical fixture', () => {
    const plain = demoFixture(ANCHOR);
    const live = demoFixture(ANCHOR, liveKeys());
    expect(flagged(live)).toEqual(flagged(plain));
    expect(flagged(live).map((f) => f.lineNo)).toEqual([9, 17, 30, 34]);
    expect(live.november.lines.map((l) => l.invoicedCents)).toEqual(plain.november.lines.map((l) => l.invoicedCents));
  });

  it('uses only real keys everywhere a key appears', () => {
    const live = demoFixture(ANCHOR, liveKeys());
    const text = JSON.stringify({ lines: live.november.lines, oct: live.october, ledger: live.ledger, tickets: live.tickets, sow: live.sow, bugs: live.sev1Bugs, epics: live.epics });
    expect(text).not.toMatch(/CHK-\d/);
    expect(text).not.toMatch(/UNMAPPED/);
    expect(live.sow.scope).toEqual({ projects: ['SRCK'], epics: ['SRCK-57', 'SRCK-58'] });
    expect(live.sow.milestones[0]!.jql).toBe(`project = SRCK AND labels = "${SEV1_LABEL}" AND statusCategory != Done`);
    expect(live.november.lines.find((l) => l.lineNo === 17)!.ticketKey).toBe(live.october.lines.find((l) => l.lineNo === 7)!.ticketKey);
  });

  it('changes line ids with the keys, so ids never collide across sites', () => {
    const plain = demoFixture(ANCHOR);
    const live = demoFixture(ANCHOR, liveKeys());
    expect(live.november.lines[0]!.id).not.toBe(plain.november.lines[0]!.id);
  });
});
