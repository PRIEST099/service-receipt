import { describe, expect, it } from 'vitest';
import { lateEvidence } from '../../../src/core/rules/lateEvidence';
import type { Worklog } from '../../../src/core/types';
import { ALL_RULES, c, makeCtx, makeHeader, makeLine, makeMilestoneLine, makeSow, makeTicket } from '../../helpers/builders';

// Header: period 2026-11-01..2026-11-30, submittedAt 2026-12-01T09:00:00.000Z; SOW graceDays 3.
const wl = (over: Partial<Worklog> = {}): Worklog => ({
  personKey: 'alice',
  minutes: 480,
  started: '2026-11-03T09:00:00.000Z',
  created: '2026-11-03T17:00:00.000Z',
  ...over,
});
const withLogs = (worklogs: Worklog[], over = {}) => makeCtx({ tickets: { 'CHK-1': makeTicket({ worklogs }) }, ...over });

describe('lateEvidence', () => {
  it('does not fire when every backing worklog was recorded before the cutoff', () => {
    const v = lateEvidence(makeLine(), makeCtx());
    expect(v?.status).toBe('SUPPORTED');
    expect(v?.atIssueCents).toBe(0);
  });

  it('fires PARTIAL for mulRate(late minutes, billed rate)', () => {
    const ctx = withLogs([wl({ minutes: 240 }), wl({ minutes: 240, created: '2026-12-01T10:00:00.000Z' })]);
    const v = lateEvidence(makeLine(), ctx);
    expect(v?.status).toBe('PARTIAL');
    expect(v?.atIssueCents).toBe(48_000);
  });

  it('caps the amount at invoiced', () => {
    const v = lateEvidence(makeLine({ minutes: 240, invoicedCents: c(48_000) }), withLogs([wl({ created: '2026-12-02T00:00:00.000Z' })]));
    expect(v?.atIssueCents).toBe(48_000);
  });

  describe('submittedAt before the grace cutoff: the cutoff is submittedAt', () => {
    it('a worklog created at the submit instant is on time; one millisecond later is late', () => {
      expect(lateEvidence(makeLine(), withLogs([wl({ created: '2026-12-01T09:00:00.000Z' })]))?.status).toBe('SUPPORTED');
      expect(lateEvidence(makeLine(), withLogs([wl({ created: '2026-12-01T09:00:00.001Z' })]))?.status).toBe('PARTIAL');
    });
  });

  describe('submittedAt after the grace cutoff: the cutoff is end of day of periodEnd + graceDays', () => {
    const lateSubmit = { invoice: makeHeader({ submittedAt: '2026-12-10T12:00:00.000Z' }) };
    it('created at 2026-12-03T23:59:59.999Z is on time; at 2026-12-04T00:00:00.000Z it is late although before submission', () => {
      expect(lateEvidence(makeLine(), withLogs([wl({ created: '2026-12-03T23:59:59.999Z' })], lateSubmit))?.status).toBe('SUPPORTED');
      expect(lateEvidence(makeLine(), withLogs([wl({ created: '2026-12-04T00:00:00.000Z' })], lateSubmit))?.status).toBe('PARTIAL');
    });
    it('with zero grace days the cutoff is the end of periodEnd', () => {
      const ctx = { ...lateSubmit, sow: makeSow({ graceDays: 0 }) };
      expect(lateEvidence(makeLine(), withLogs([wl({ created: '2026-11-30T23:59:59.999Z' })], ctx))?.status).toBe('SUPPORTED');
      expect(lateEvidence(makeLine(), withLogs([wl({ created: '2026-12-01T00:00:00.000Z' })], ctx))?.status).toBe('PARTIAL');
    });
  });

  it('period boundaries: started at 00:00:00.000Z on periodStart and 23:59:59.999Z on periodEnd back the line', () => {
    const late = '2026-12-05T00:00:00.000Z';
    expect(lateEvidence(makeLine(), withLogs([wl({ started: '2026-11-01T00:00:00.000Z', created: late })]))?.status).toBe('PARTIAL');
    expect(lateEvidence(makeLine(), withLogs([wl({ started: '2026-11-30T23:59:59.999Z', created: late })]))?.status).toBe('PARTIAL');
  });

  it('period boundaries: worklogs started one millisecond outside the period do not back the line', () => {
    const late = '2026-12-05T00:00:00.000Z';
    expect(lateEvidence(makeLine(), withLogs([wl({ started: '2026-10-31T23:59:59.999Z', created: late })]))?.status).toBe('SUPPORTED');
    expect(lateEvidence(makeLine(), withLogs([wl({ started: '2026-12-01T00:00:00.000Z', created: late })]))?.status).toBe('SUPPORTED');
  });

  it('ignores late worklogs by another person', () => {
    expect(lateEvidence(makeLine(), withLogs([wl(), wl({ personKey: 'bob', created: '2026-12-09T00:00:00.000Z' })]))?.status).toBe(
      'SUPPORTED',
    );
  });

  it('missing data: no ticket evidence, no rate, no person, or a milestone line is not applicable', () => {
    expect(lateEvidence(makeLine({ ticketKey: 'CHK-404' }), makeCtx())).toBeNull();
    expect(lateEvidence(makeLine({ rateCents: undefined }), makeCtx())).toBeNull();
    expect(lateEvidence(makeLine({ personKey: undefined }), makeCtx())).toBeNull();
    expect(lateEvidence(makeMilestoneLine(), makeCtx())).toBeNull();
  });

  it('disabled: returns null when LATE_EVIDENCE is not enabled', () => {
    const ctx = withLogs([wl({ created: '2026-12-09T00:00:00.000Z' })], { enabled: new Set(ALL_RULES.filter((r) => r !== 'LATE_EVIDENCE')) });
    expect(lateEvidence(makeLine(), ctx)).toBeNull();
  });

  it('evidence refs: each late worklog and the ticket', () => {
    const v = lateEvidence(makeLine(), withLogs([wl(), wl({ minutes: 60, started: '2026-11-04T09:00:00.000Z', created: '2026-12-02T08:00:00.000Z' })]));
    expect(v?.evidence).toEqual([
      { type: 'worklog', ref: 'CHK-1/worklog/alice/2026-11-04T09:00:00.000Z', label: '60 min started 2026-11-04T09:00:00.000Z, recorded 2026-12-02T08:00:00.000Z (matched by name in the demo data)' },
      { type: 'ticket', ref: 'CHK-1', label: 'Ticket CHK-1' },
    ]);
    expect(v?.atIssueCents).toBe(12_000);
    expect(v?.message).toContain('2026-12-01T09:00:00.000Z');
  });
});
