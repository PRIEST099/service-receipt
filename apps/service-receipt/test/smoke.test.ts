// Scaffold smoke test: checks the frozen scaffold data is self-consistent. It does not call
// any core function that is still a stub. FROZEN with the scaffold.
import { describe, expect, it } from 'vitest';
import { CSV_COLUMNS, MAX_BYTES, MAX_LINES } from '../src/core/csv';
import { DEMO_FLAGGED, DEMO_INVOICED_CENTS, DEMO_LINE_COUNT } from '../src/core/fixtures/demo';
import { ALL_RULE_IDS, RULES } from '../src/core/rules/index';
import { ALL_RULES } from './helpers/builders';
import { DEMO_SCRIPT, INVOICED_CENTS } from './golden/script';
import expected from './traps/expected.json' with { type: 'json' };
import { TRAP_TITLES } from './traps/traps';

describe('scaffold', () => {
  it('CSV template has the 14 architecture columns in order', () => {
    expect(CSV_COLUMNS).toEqual([
      'invoice_number', 'vendor', 'period_start', 'period_end', 'line_no', 'kind', 'person',
      'role', 'ticket', 'hours', 'rate', 'amount', 'milestone', 'description',
    ]);
    expect(MAX_LINES).toBe(200);
    expect(MAX_BYTES).toBe(262144);
  });

  it('registers each of the nine rules exactly once, each with a function', () => {
    expect(new Set(ALL_RULE_IDS).size).toBe(9);
    expect([...ALL_RULE_IDS].sort()).toEqual([...ALL_RULES].sort());
    for (const r of RULES) expect(typeof r.rule).toBe('function');
  });

  it('golden script conserves money at every step: released + held + credited = invoiced, 0 <= disputed <= held', () => {
    expect(DEMO_SCRIPT.map((s) => s.step)).toEqual(['3', '4', '6', '7a', '7b', '7c', '7d', '7e', '7f']);
    for (const s of DEMO_SCRIPT) {
      expect(s.releasedCents + s.heldCents + s.creditedCents, `step ${s.step}`).toBe(INVOICED_CENTS);
      expect(s.disputedCents).toBeGreaterThanOrEqual(0);
      expect(s.disputedCents).toBeLessThanOrEqual(s.heldCents);
    }
  });

  it('flagged demo lines add up to the step-3 dispute and the invoice total matches the script', () => {
    const flagged = Object.values(DEMO_FLAGGED).reduce((sum, f) => sum + f.cents, 0);
    expect(flagged).toBe(DEMO_SCRIPT[0]!.disputedCents);
    expect(DEMO_INVOICED_CENTS).toBe(INVOICED_CENTS);
    expect(DEMO_LINE_COUNT).toBe(34);
    expect(Object.values(DEMO_FLAGGED).map((f) => f.lineNo).sort((a, b) => a - b)).toEqual([9, 17, 30, 34]);
  });

  it('trap skeleton lists T01..T20 in order, matching expected.json', () => {
    expect(TRAP_TITLES.map(([id]) => id)).toEqual(Array.from({ length: 20 }, (_, i) => `T${String(i + 1).padStart(2, '0')}`));
    expect(expected.map((e: { id: string }) => e.id)).toEqual(TRAP_TITLES.map(([id]) => id));
  });
});
