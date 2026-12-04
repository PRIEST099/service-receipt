import { describe, expect, it } from 'vitest';
import { notOnRoster } from '../../../src/core/rules/notOnRoster';
import { ALL_RULES, makeCtx, makeLine, makeMilestoneLine, makeRoster, makeSow } from '../../helpers/builders';

const withRoster = (...roster: ReturnType<typeof makeRoster>[]) => makeCtx({ sow: makeSow({ roster }) });

describe('notOnRoster', () => {
  it('fires UNSUPPORTED for the full amount when the person has no roster entry', () => {
    const v = notOnRoster(makeLine({ personKey: 'bob' }), makeCtx());
    expect(v?.status).toBe('UNSUPPORTED');
    expect(v?.atIssueCents).toBe(96_000);
    expect(v?.message).toContain('bob');
  });

  it('does not fire when the person is active in the period', () => {
    const v = notOnRoster(makeLine(), makeCtx());
    expect(v?.status).toBe('SUPPORTED');
    expect(v?.atIssueCents).toBe(0);
  });

  it('boundary: active from the last day of the period counts; from the day after does not (roster start after period)', () => {
    expect(notOnRoster(makeLine(), withRoster(makeRoster({ activeFrom: '2026-11-30' })))?.status).toBe('SUPPORTED');
    expect(notOnRoster(makeLine(), withRoster(makeRoster({ activeFrom: '2026-12-01' })))?.status).toBe('UNSUPPORTED');
  });

  it('boundary: active until the first day of the period counts; until the day before does not', () => {
    expect(notOnRoster(makeLine(), withRoster(makeRoster({ activeTo: '2026-11-01' })))?.status).toBe('SUPPORTED');
    const v = notOnRoster(makeLine(), withRoster(makeRoster({ activeTo: '2026-10-31' })));
    expect(v?.status).toBe('UNSUPPORTED');
    expect(v?.message).toContain('2026-10-31');
  });

  it('any one active entry among several is enough', () => {
    const ctx = withRoster(makeRoster({ activeTo: '2026-06-30' }), makeRoster({ activeFrom: '2026-11-10', role: 'qa' }));
    expect(notOnRoster(makeLine(), ctx)?.status).toBe('SUPPORTED');
  });

  it('missing data: a line without a person is not applicable; an empty roster fires', () => {
    expect(notOnRoster(makeMilestoneLine(), makeCtx())).toBeNull();
    expect(notOnRoster(makeLine({ personKey: undefined }), makeCtx())).toBeNull();
    expect(notOnRoster(makeLine(), withRoster())?.status).toBe('UNSUPPORTED');
  });

  it('disabled: returns null when NOT_ON_ROSTER is not enabled', () => {
    const ctx = makeCtx({ enabled: new Set(ALL_RULES.filter((r) => r !== 'NOT_ON_ROSTER')) });
    expect(notOnRoster(makeLine({ personKey: 'bob' }), ctx)).toBeNull();
  });

  it('evidence refs: points at the SOW roster entry, or the roster when there is none', () => {
    expect(notOnRoster(makeLine(), makeCtx())?.evidence).toEqual([expect.objectContaining({ type: 'sow', ref: 'sow-1#roster/alice' })]);
    expect(notOnRoster(makeLine({ personKey: 'bob' }), makeCtx())?.evidence).toEqual([
      expect.objectContaining({ type: 'sow', ref: 'sow-1#roster' }),
    ]);
  });
});
