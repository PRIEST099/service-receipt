import { describe, expect, it } from 'vitest';
import { rateDrift } from '../../../src/core/rules/rateDrift';
import { ALL_RULES, c, makeCtx, makeLine, makeMilestoneLine } from '../../helpers/builders';

describe('rateDrift', () => {
  it('fires PARTIAL for invoiced - mulRate(minutes, card) when the billed rate is above the card', () => {
    // 8 h at $150 = $1,200 against a $120 card = $960.
    const v = rateDrift(makeLine({ rateCents: c(15_000), invoicedCents: c(120_000) }), makeCtx());
    expect(v?.status).toBe('PARTIAL');
    expect(v?.atIssueCents).toBe(24_000);
  });

  it('does not fire at the card rate (rate equal to card) or below it', () => {
    expect(rateDrift(makeLine(), makeCtx())?.status).toBe('SUPPORTED');
    const below = rateDrift(makeLine({ rateCents: c(10_000), invoicedCents: c(80_000) }), makeCtx());
    expect(below?.status).toBe('SUPPORTED');
    expect(below?.atIssueCents).toBe(0);
  });

  it('boundary: one cent per hour above card fires, with half-up rounding of the card amount', () => {
    // 480 min at 12,001 = floor((5,760,480 + 30) / 60) = 96,008
    expect(rateDrift(makeLine({ rateCents: c(12_001), invoicedCents: c(96_008) }), makeCtx())?.atIssueCents).toBe(8);
    // 50 min: billed floor((600,050+30)/60) = 10,001; card floor((600,000+30)/60) = 10,000
    const v = rateDrift(makeLine({ minutes: 50, rateCents: c(12_001), invoicedCents: c(10_001) }), makeCtx());
    expect(v?.status).toBe('PARTIAL');
    expect(v?.atIssueCents).toBe(1);
  });

  it('falls back to the person roster role when the line role is not on the card (role typo)', () => {
    const v = rateDrift(makeLine({ role: 'devv' }), makeCtx());
    expect(v?.status).toBe('SUPPORTED');
    expect(v?.evidence[0]?.label).toContain('roster role');
    expect(rateDrift(makeLine({ role: 'devv', rateCents: c(13_000), invoicedCents: c(104_000) }), makeCtx())?.atIssueCents).toBe(8_000);
  });

  it('with no card rate at all, the whole amount is at issue', () => {
    const v = rateDrift(makeLine({ personKey: 'bob', role: 'architect' }), makeCtx());
    expect(v?.status).toBe('PARTIAL');
    expect(v?.atIssueCents).toBe(96_000);
  });

  it('never puts a negative amount at issue when the invoiced amount is below the card amount', () => {
    const v = rateDrift(makeLine({ rateCents: c(15_000), invoicedCents: c(50_000) }), makeCtx());
    expect(v?.atIssueCents).toBe(0);
  });

  it('missing data: no minutes, no rate, or a milestone line is not applicable', () => {
    expect(rateDrift(makeLine({ minutes: undefined }), makeCtx())).toBeNull();
    expect(rateDrift(makeLine({ rateCents: undefined }), makeCtx())).toBeNull();
    expect(rateDrift(makeMilestoneLine(), makeCtx())).toBeNull();
  });

  it('disabled: returns null when RATE_DRIFT is not enabled', () => {
    const ctx = makeCtx({ enabled: new Set(ALL_RULES.filter((r) => r !== 'RATE_DRIFT')) });
    expect(rateDrift(makeLine({ rateCents: c(15_000), invoicedCents: c(120_000) }), ctx)).toBeNull();
  });

  it('evidence refs: names the SOW rate card entry for the role', () => {
    const v = rateDrift(makeLine({ rateCents: c(15_000), invoicedCents: c(120_000) }), makeCtx());
    expect(v?.evidence).toEqual([{ type: 'sow', ref: 'sow-1#rates/dev', label: 'Card rate for dev: $120.00/h' }]);
  });
});
