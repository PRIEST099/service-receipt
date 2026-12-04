import { describe, expect, it } from 'vitest';
import { outOfScope } from '../../../src/core/rules/outOfScope';
import { ALL_RULES, makeCtx, makeLine, makeMilestoneLine, makeSow, makeTicket } from '../../helpers/builders';

const epicSow = makeSow({ scope: { projects: ['CHK'], epics: ['CHK-100'] } });

describe('outOfScope', () => {
  it('fires UNSUPPORTED for the full amount when the project is outside the SOW', () => {
    const ctx = makeCtx({ tickets: { 'OPS-7': makeTicket({ key: 'OPS-7', projectKey: 'OPS' }) } });
    const v = outOfScope(makeLine({ ticketKey: 'OPS-7' }), ctx);
    expect(v?.status).toBe('UNSUPPORTED');
    expect(v?.atIssueCents).toBe(96_000);
    expect(v?.message).toContain('OPS');
  });

  it('does not fire for a ticket in a scoped project', () => {
    const v = outOfScope(makeLine(), makeCtx());
    expect(v?.status).toBe('SUPPORTED');
    expect(v?.atIssueCents).toBe(0);
  });

  it('boundary: with scoped epics, the ticket epic must be listed', () => {
    const inEpic = makeCtx({ sow: epicSow, tickets: { 'CHK-1': makeTicket({ epicKey: 'CHK-100' }) } });
    expect(outOfScope(makeLine(), inEpic)?.status).toBe('SUPPORTED');
    const otherEpic = makeCtx({ sow: epicSow, tickets: { 'CHK-1': makeTicket({ epicKey: 'CHK-200' }) } });
    expect(outOfScope(makeLine(), otherEpic)?.status).toBe('UNSUPPORTED');
    const noEpic = makeCtx({ sow: epicSow });
    expect(outOfScope(makeLine(), noEpic)?.message).toContain('epic (none)');
  });

  it('matches a lowercase ticket key against upper-case evidence', () => {
    expect(outOfScope(makeLine({ ticketKey: 'chk-1' }), makeCtx())?.status).toBe('SUPPORTED');
  });

  it('missing data: an unknown ticket, a ticket that no longer exists, or no ticket at all fires', () => {
    const unknown = outOfScope(makeLine({ ticketKey: 'CHK-999' }), makeCtx());
    expect(unknown?.status).toBe('UNSUPPORTED');
    expect(unknown?.message).toContain('CHK-999');
    expect(outOfScope(makeLine(), makeCtx({ tickets: { 'CHK-1': makeTicket({ exists: false }) } }))?.status).toBe('UNSUPPORTED');
    expect(outOfScope(makeLine({ ticketKey: undefined }), makeCtx())?.status).toBe('UNSUPPORTED');
  });

  it('is not applicable to milestone lines', () => {
    expect(outOfScope(makeMilestoneLine(), makeCtx())).toBeNull();
  });

  it('disabled: returns null when OUT_OF_SCOPE is not enabled', () => {
    const ctx = makeCtx({ enabled: new Set(ALL_RULES.filter((r) => r !== 'OUT_OF_SCOPE')) });
    expect(outOfScope(makeLine({ ticketKey: 'CHK-999' }), ctx)).toBeNull();
  });

  it('evidence refs: the ticket and the SOW scope', () => {
    const ctx = makeCtx({ tickets: { 'OPS-7': makeTicket({ key: 'OPS-7', projectKey: 'OPS' }) } });
    const v = outOfScope(makeLine({ ticketKey: 'OPS-7' }), ctx);
    expect(v?.evidence.map((e) => [e.type, e.ref])).toEqual([
      ['ticket', 'OPS-7'],
      ['sow', 'sow-1#scope'],
    ]);
    expect(outOfScope(makeLine({ ticketKey: 'CHK-999' }), makeCtx())?.evidence).toEqual([
      expect.objectContaining({ type: 'ticket', ref: 'CHK-999' }),
    ]);
  });
});
