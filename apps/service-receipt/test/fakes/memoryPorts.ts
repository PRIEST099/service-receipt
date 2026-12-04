// In-memory ports for use-case tests: the real repo over the SQL fake, a lock map, a recording
// queue, a settable clock and an evidence port that serves a demo fixture's tickets and counts.
import { createRepo } from '../../src/db/repo';
import type { DemoFixture } from '../../src/core/fixtures/demo';
import type { CounterEvidenceInput } from '../../src/core/types';
import type { EvidencePort, LockPort, Ports, QueuePort, RepoPort, Settings } from '../../src/ports';
import { SqlFake } from './sqlFake';

export interface MemoryPorts extends Ports {
  sql: SqlFake;
  pushed: { queue: string; body: Record<string, string | number> }[];
  setNow(iso: string): void;
  locks: Map<string, { owner: string; expiresAt: number }>;
  evidenceCalls: { collect: number; counter: number };
  setCounts(counts: Record<string, number | null>): void;
  failEvidence: Error | null;
}

export function memoryLock(locks: Map<string, { owner: string; expiresAt: number }>, nowMs: () => number): LockPort {
  return {
    async acquire(key, ttlMs, owner) {
      const held = locks.get(key);
      if (held && held.expiresAt > nowMs()) return false;
      locks.set(key, { owner, expiresAt: nowMs() + ttlMs });
      return true;
    },
    async release(key, owner) {
      if (locks.get(key)?.owner === owner) locks.delete(key);
    },
  };
}

export function fixtureEvidence(fx: DemoFixture, state: { counts: Record<string, number | null>; fail: Error | null; calls: { collect: number; counter: number } }): EvidencePort {
  return {
    async collect({ ticketKeys }) {
      state.calls.collect += 1;
      if (state.fail) throw state.fail;
      const tickets = Object.fromEntries(ticketKeys.filter((k) => fx.tickets[k]).map((k) => [k, fx.tickets[k]!]));
      return { tickets, counts: { ...state.counts } };
    },
    async counterEvidence() {
      state.calls.counter += 1;
      const ce: CounterEvidenceInput = { tickets: fx.counterEvidence.tickets, siblings: fx.counterEvidence.siblings };
      return ce;
    },
  };
}

export function memoryPorts(fx: DemoFixture, opts: { now?: string; settings?: Partial<Settings>; repo?: (r: RepoPort) => RepoPort } = {}): MemoryPorts {
  const sql = new SqlFake();
  let now = opts.now ?? `${fx.november.header.submittedAt}`;
  const pushed: MemoryPorts['pushed'] = [];
  const locks = new Map<string, { owner: string; expiresAt: number }>();
  const state = { counts: { ...fx.countsBefore }, fail: null as Error | null, calls: { collect: 0, counter: 0 } };
  const queue: QueuePort = {
    async push(q, body) {
      pushed.push({ queue: q, body });
    },
  };
  const base = createRepo(sql.port());
  const ports: MemoryPorts = {
    sql,
    pushed,
    locks,
    clock: { now: () => now },
    setNow: (iso) => {
      now = iso;
    },
    queue,
    lock: memoryLock(locks, () => Date.parse(now)),
    repo: opts.repo ? opts.repo(base) : base,
    evidence: fixtureEvidence(fx, state),
    settings: { get: async () => ({ demoMode: true, realSiteRules: false, ...opts.settings }) },
    evidenceCalls: state.calls,
    setCounts: (c) => {
      state.counts = { ...c };
    },
    get failEvidence() {
      return state.fail;
    },
    set failEvidence(e: Error | null) {
      state.fail = e;
    },
  };
  return ports;
}
