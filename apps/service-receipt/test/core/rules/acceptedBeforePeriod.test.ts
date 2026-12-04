import { describe, expect, it } from 'vitest';
import { acceptedBeforePeriod } from '../../../src/core/rules/acceptedBeforePeriod';
import { defaultEnabledRules } from '../../../src/core/rules/index';
import { ALL_RULES, makeCtx, makeLine, makeMilestoneLine, makeTicket } from '../../helpers/builders';

const resolved = (resolvedAt: string | undefined, reopenedInPeriod = false) =>
  makeCtx({ tickets: { 'CHK-1': makeTicket({ resolvedAt, reopenedInPeriod }) } });

describe('acceptedBeforePeriod', () => {
  it('fires UNSUPPORTED for the full amount when the ticket was resolved before the period and not reopened', () => {
    const v = acceptedBeforePeriod(makeLine(), resolved('2026-10-15T12:00:00.000Z'));
    expect(v?.status).toBe('UNSUPPORTED');
    expect(v?.atIssueCents).toBe(96_000);
  });

  it('does not fire for an unresolved ticket, one resolved in the period, or one reopened in the period', () => {
    expect(acceptedBeforePeriod(makeLine(), resolved(undefined))?.status).toBe('SUPPORTED');
    expect(acceptedBeforePeriod(makeLine(), resolved('2026-11-20T00:00:00.000Z'))?.status).toBe('SUPPORTED');
    const reopened = acceptedBeforePeriod(makeLine(), resolved('2026-10-15T12:00:00.000Z', true));
    expect(reopened?.status).toBe('SUPPORTED');
    expect(reopened?.message).toContain('reopened');
  });

  it('period boundaries: resolved at periodStart 00:00:00.000Z is in the period; one millisecond earlier is before it', () => {
    expect(acceptedBeforePeriod(makeLine(), resolved('2026-11-01T00:00:00.000Z'))?.status).toBe('SUPPORTED');
    expect(acceptedBeforePeriod(makeLine(), resolved('2026-10-31T23:59:59.999Z'))?.status).toBe('UNSUPPORTED');
  });

  it('missing data: no ticket evidence, no ticket key, or a milestone line is not applicable', () => {
    expect(acceptedBeforePeriod(makeLine({ ticketKey: 'CHK-404' }), resolved('2026-10-15T12:00:00.000Z'))).toBeNull();
    expect(acceptedBeforePeriod(makeLine({ ticketKey: undefined }), resolved('2026-10-15T12:00:00.000Z'))).toBeNull();
    expect(acceptedBeforePeriod(makeMilestoneLine(), resolved('2026-10-15T12:00:00.000Z'))).toBeNull();
  });

  it('disabled: off by default (realSiteRules false) and whenever not enabled', () => {
    const ctx = resolved('2026-10-15T12:00:00.000Z');
    expect(acceptedBeforePeriod(makeLine(), { ...ctx, enabled: defaultEnabledRules(false) })).toBeNull();
    expect(acceptedBeforePeriod(makeLine(), { ...ctx, enabled: defaultEnabledRules(true) })?.status).toBe('UNSUPPORTED');
    expect(acceptedBeforePeriod(makeLine(), { ...ctx, enabled: new Set(ALL_RULES.filter((r) => r !== 'ACCEPTED_BEFORE_PERIOD')) })).toBeNull();
  });

  it('evidence refs: the ticket with its resolution date', () => {
    const v = acceptedBeforePeriod(makeLine({ ticketKey: 'chk-1' }), resolved('2026-10-15T12:00:00.000Z'));
    expect(v?.evidence).toEqual([{ type: 'ticket', ref: 'CHK-1', label: 'Ticket CHK-1 resolved 2026-10-15T12:00:00.000Z' }]);
  });
});
