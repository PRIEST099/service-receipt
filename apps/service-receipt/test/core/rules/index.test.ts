import { describe, expect, it } from 'vitest';
import { ALL_RULE_IDS, RULES, defaultEnabledRules } from '../../../src/core/rules/index';
import type { RuleId } from '../../../src/core/types';
import { ALL_RULES, makeCtx, makeLine, makeMilestoneLine, makeTicket } from '../../helpers/builders';

describe('rules/index', () => {
  it('defaultEnabledRules(false) enables every rule except ACCEPTED_BEFORE_PERIOD', () => {
    const set = defaultEnabledRules(false);
    expect(set.has('ACCEPTED_BEFORE_PERIOD')).toBe(false);
    expect([...set].sort()).toEqual(ALL_RULES.filter((r) => r !== 'ACCEPTED_BEFORE_PERIOD').sort());
  });

  it('defaultEnabledRules(true) enables all nine', () => {
    expect([...defaultEnabledRules(true)].sort()).toEqual([...ALL_RULE_IDS].sort());
    expect(defaultEnabledRules(true).size).toBe(9);
  });

  it('every registered rule returns null with an empty enabled set', () => {
    const ctx = makeCtx({ enabled: new Set<RuleId>() });
    for (const { rule } of RULES) {
      expect(rule(makeLine(), ctx)).toBeNull();
      expect(rule(makeMilestoneLine(), ctx)).toBeNull();
    }
  });

  it('each rule reports its own registry id, and a rule enabled alone is the only one that answers', () => {
    // A ticket resolved before the period, so every T&M rule is applicable.
    const tickets = { 'CHK-1': makeTicket({ resolvedAt: '2026-10-01T00:00:00.000Z' }) };
    for (const { id, rule } of RULES) {
      const ctx = makeCtx({ tickets, enabled: new Set<RuleId>([id]) });
      const verdicts = [makeLine(), makeMilestoneLine()].map((l) => rule(l, ctx)).filter((v) => v !== null);
      expect(verdicts.length, id).toBeGreaterThan(0);
      for (const v of verdicts) expect(v.rule).toBe(id);
      for (const other of RULES.filter((r) => r.id !== id)) expect(other.rule(makeLine(), ctx), other.id).toBeNull();
    }
  });
});
