// Offline stand-in for @forge/sql: migrationRunner records what it was given; `sql` executes
// through whatever SqlPort-like engine the test installs (normally test/fakes/sqlFake.ts).
type Engine = { query(sql: string, params: unknown[]): Promise<unknown> };

let engine: Engine | null = null;
export function __setSqlEngine(e: Engine | null): void {
  engine = e;
}

export const sql = {
  prepare(query: string) {
    let params: unknown[] = [];
    return {
      bindParams(...args: unknown[]) {
        params = args;
        return this;
      },
      async execute() {
        if (!engine) throw new Error('no SQL engine installed');
        return { rows: await engine.query(query, params) };
      },
    };
  },
};

export const runner = {
  enqueued: [] as { name: string; statement: string }[],
  applied: new Set<string>(),
  runs: 0,
  delayMs: 0,
  fail: null as Error | null,
};

export const migrationRunner = {
  enqueue(name: string, statement: string) {
    if (runner.enqueued.some((m) => m.name === name)) throw new Error(`duplicate migration ${name}`);
    runner.enqueued.push({ name, statement });
    return migrationRunner;
  },
  async run(): Promise<string[]> {
    runner.runs += 1;
    if (runner.delayMs) await new Promise((r) => setTimeout(r, runner.delayMs));
    if (runner.fail) throw runner.fail;
    const ran = runner.enqueued.filter((m) => !runner.applied.has(m.name)).map((m) => m.name);
    for (const n of ran) runner.applied.add(n);
    return ran;
  },
  async list() {
    return [...runner.applied].map((name, i) => ({ id: i + 1, name, migratedAt: new Date(0) }));
  },
};
export default sql;
