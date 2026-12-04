// A small in-memory SQL engine for offline adapter tests. It builds its tables from the real
// MIGRATIONS DDL and executes the exact statements the repo sends, within the subset repo.ts
// promises to use. It is strict on purpose: an unknown column, a value of the wrong type or
// format for its column (DATE, DATETIME(3), VARCHAR length, safe integers), a NULL in a NOT NULL
// column, a duplicate key on a plain INSERT, a literal in a WHERE clause or a second statement all
// throw, so the repo cannot drift from the schema without a test failing.
import { MIGRATIONS } from '../../src/db/migrations';
import type { SqlPort, SqlRow, SqlValue } from '../../src/db/sql';

interface Column {
  name: string;
  type: string;
  size?: number;
  nullable: boolean;
}

interface Table {
  name: string;
  columns: Map<string, Column>;
  keys: string[][]; // primary key first, then unique keys
  rows: Record<string, SqlValue>[];
}

export interface SqlFakeOptions {
  /** Return BIGINT columns as numeric strings (TiDB drivers sometimes do). */
  bigintAsString?: boolean;
  /** Return DATE columns with a ' 00:00:00' suffix. */
  dateWithTime?: boolean;
}

function splitTop(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of s) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) {
      out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const cols = (s: string): string[] => s.split(',').map((c) => c.trim());

export function parseCreateTable(ddl: string): Table {
  const m = /^CREATE TABLE IF NOT EXISTS (\w+) \((.*)\)$/s.exec(ddl.trim());
  if (!m) throw new Error(`not a CREATE TABLE: ${ddl.slice(0, 60)}`);
  const table: Table = { name: m[1]!, columns: new Map(), keys: [], rows: [] };
  const unique: string[][] = [];
  for (const part of splitTop(m[2]!)) {
    let k: RegExpExecArray | null;
    if ((k = /^PRIMARY KEY \(([^)]+)\)$/.exec(part))) table.keys.unshift(cols(k[1]!));
    else if ((k = /^UNIQUE KEY \w+ \(([^)]+)\)$/.exec(part))) unique.push(cols(k[1]!));
    else if (/^INDEX \w+ \([^)]+\)$/.test(part)) continue;
    else if ((k = /^(\w+) ([A-Z]+)(?:\((\d+)\))? (NOT NULL|NULL)$/.exec(part))) {
      const col: Column = { name: k[1]!, type: k[2]!, nullable: k[4] === 'NULL' };
      if (k[3]) col.size = Number(k[3]);
      table.columns.set(col.name, col);
    } else throw new Error(`${table.name}: cannot parse "${part}"`);
  }
  if (table.keys.length === 0) throw new Error(`${table.name}: no primary key`);
  table.keys.push(...unique);
  for (const key of table.keys) for (const c of key) if (!table.columns.has(c)) throw new Error(`${table.name}: key column ${c} undefined`);
  return table;
}

function checkValue(t: Table, col: Column, v: SqlValue): void {
  const where = `${t.name}.${col.name}`;
  if (v === null || v === undefined) {
    if (!col.nullable) throw new Error(`${where} is NOT NULL`);
    return;
  }
  switch (col.type) {
    case 'VARCHAR':
    case 'CHAR':
      if (typeof v !== 'string') throw new Error(`${where}: expected string, got ${typeof v}`);
      if (col.size !== undefined && v.length > col.size) throw new Error(`${where}: ${v.length} chars > ${col.size}`);
      return;
    case 'TEXT':
    case 'MEDIUMTEXT':
      if (typeof v !== 'string') throw new Error(`${where}: expected string`);
      return;
    case 'TINYINT':
    case 'INT':
    case 'BIGINT':
      if (typeof v !== 'number' || !Number.isSafeInteger(v)) throw new Error(`${where}: ${String(v)} is not a safe integer`);
      if (col.type === 'TINYINT' && (v < -128 || v > 127)) throw new Error(`${where}: out of TINYINT range`);
      return;
    case 'DATE':
      if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new Error(`${where}: "${String(v)}" is not a DATE literal`);
      return;
    case 'DATETIME':
      if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}$/.test(v)) throw new Error(`${where}: "${String(v)}" is not a DATETIME(3) literal`);
      return;
    default:
      throw new Error(`${where}: unknown type ${col.type}`);
  }
}

function compare(a: SqlValue, b: SqlValue): number {
  if (a === b) return 0;
  if (a === null || a === undefined) return -1;
  if (b === null || b === undefined) return 1;
  return a < b ? -1 : 1;
}

type Cond = { col: string; values: number[] }; // indexes into params

export class SqlFake {
  readonly tables = new Map<string, Table>();
  readonly log: { sql: string; params: readonly SqlValue[] }[] = [];
  /** When set, called before each statement; throw from it to simulate an interruption. */
  beforeExec: ((sql: string, params: readonly SqlValue[]) => void) | null = null;

  constructor(private readonly opts: SqlFakeOptions = {}) {
    for (const m of MIGRATIONS) {
      const t = parseCreateTable(m.sql);
      if (!this.tables.has(t.name)) this.tables.set(t.name, t);
    }
  }

  private table(name: string): Table {
    const t = this.tables.get(name);
    if (!t) throw new Error(`no table ${name}`);
    return t;
  }

  private column(t: Table, name: string): Column {
    const c = t.columns.get(name);
    if (!c) throw new Error(`${t.name} has no column ${name}`);
    return c;
  }

  private parseWhere(t: Table, where: string | undefined, start: number): { conds: Cond[]; next: number } {
    const conds: Cond[] = [];
    let p = start;
    if (!where) return { conds, next: p };
    for (const part of where.split(/\s+AND\s+/)) {
      let m: RegExpExecArray | null;
      if ((m = /^(\w+) = \?$/.exec(part.trim()))) {
        this.column(t, m[1]!);
        conds.push({ col: m[1]!, values: [p++] });
      } else if ((m = /^(\w+) IN \(([?, ]+)\)$/.exec(part.trim()))) {
        this.column(t, m[1]!);
        const n = m[2]!.split(',').length;
        conds.push({ col: m[1]!, values: Array.from({ length: n }, () => p++) });
      } else throw new Error(`unsupported WHERE term "${part}"`);
    }
    return { conds, next: p };
  }

  private matches(row: Record<string, SqlValue>, conds: Cond[], params: readonly SqlValue[]): boolean {
    return conds.every((c) => c.values.some((i) => params[i] !== null && params[i] !== undefined && row[c.col] === params[i]));
  }

  private out(t: Table, row: Record<string, SqlValue>, names: string[]): SqlRow {
    const r: SqlRow = {};
    for (const n of names) {
      const col = this.column(t, n);
      let v = row[n] ?? null;
      if (v !== null && col.type === 'BIGINT' && this.opts.bigintAsString) v = String(v);
      if (v !== null && col.type === 'DATE' && this.opts.dateWithTime) v = `${String(v)} 00:00:00`;
      r[n] = v;
    }
    return r;
  }

  private keyOf(row: Record<string, SqlValue>, key: string[]): string {
    return JSON.stringify(key.map((k) => row[k]));
  }

  run(sql: string, params: readonly SqlValue[] = []): SqlRow[] | { affectedRows: number } {
    this.log.push({ sql, params });
    this.beforeExec?.(sql, params);
    if (sql.includes(';')) throw new Error('one statement per call');
    if (/'|"/.test(sql)) throw new Error(`literals are not allowed: ${sql}`);
    const holes = (sql.match(/\?/g) ?? []).length;
    if (holes !== params.length) throw new Error(`${holes} placeholders, ${params.length} params: ${sql}`);
    let m: RegExpExecArray | null;

    if ((m = /^SELECT (.+?) FROM (\w+)(?: WHERE (.+?))?(?: ORDER BY (.+?))?(?: LIMIT (\d+))?$/.exec(sql))) {
      const t = this.table(m[2]!);
      const { conds } = this.parseWhere(t, m[3], 0);
      let rows = t.rows.filter((r) => this.matches(r, conds, params));
      if (m[4]) {
        const order = m[4].split(',').map((o) => {
          const [c, dir] = o.trim().split(/\s+/);
          this.column(t, c!);
          return { c: c!, desc: dir === 'DESC' };
        });
        rows = [...rows].sort((a, b) => {
          for (const o of order) {
            const d = compare(a[o.c] ?? null, b[o.c] ?? null);
            if (d) return o.desc ? -d : d;
          }
          return 0;
        });
      }
      if (m[5]) rows = rows.slice(0, Number(m[5]));
      if (/^COUNT\(\*\) AS (\w+)$/.test(m[1]!)) {
        const alias = /AS (\w+)/.exec(m[1]!)![1]!;
        return [{ [alias]: this.opts.bigintAsString ? String(rows.length) : rows.length }];
      }
      const names = cols(m[1]!);
      for (const n of names) this.column(t, n);
      return rows.map((r) => this.out(t, r, names));
    }

    if ((m = /^INSERT (IGNORE )?INTO (\w+) \(([^)]+)\) VALUES (.+?)(?: ON DUPLICATE KEY UPDATE (.+))?$/.exec(sql))) {
      const t = this.table(m[2]!);
      const names = cols(m[3]!);
      for (const n of names) this.column(t, n);
      const tuples = splitTop(m[4]!);
      const updates = m[5]
        ? m[5].split(',').map((u) => {
            const um = /^(\w+) = VALUES\((\w+)\)$/.exec(u.trim());
            if (!um || um[1] !== um[2]) throw new Error(`unsupported update "${u}"`);
            this.column(t, um[1]!);
            return um[1]!;
          })
        : null;
      let p = 0;
      let affected = 0;
      for (const tuple of tuples) {
        if (tuple !== `(${names.map(() => '?').join(', ')})`) throw new Error(`bad VALUES tuple ${tuple}`);
        const row: Record<string, SqlValue> = {};
        for (const c of t.columns.values()) row[c.name] = null;
        for (const n of names) row[n] = params[p++] ?? null;
        for (const c of t.columns.values()) checkValue(t, c, row[c.name] ?? null);
        const clash = t.rows.find((r) => t.keys.some((k) => this.keyOf(r, k) === this.keyOf(row, k)));
        if (clash) {
          if (m[1]) continue;
          if (!updates) throw new Error(`duplicate key in ${t.name}`);
          for (const u of updates) clash[u] = row[u] ?? null;
          affected += 2;
          continue;
        }
        t.rows.push(row);
        affected += 1;
      }
      return { affectedRows: affected };
    }

    if ((m = /^UPDATE (\w+) SET (.+?) WHERE (.+)$/.exec(sql))) {
      const t = this.table(m[1]!);
      const sets = m[2]!.split(',').map((s) => {
        const sm = /^(\w+) = \?$/.exec(s.trim());
        if (!sm) throw new Error(`unsupported SET "${s}"`);
        return this.column(t, sm[1]!);
      });
      const { conds } = this.parseWhere(t, m[3], sets.length);
      let affected = 0;
      for (const row of t.rows) {
        if (!this.matches(row, conds, params)) continue;
        sets.forEach((c, i) => {
          checkValue(t, c, params[i] ?? null);
          row[c.name] = params[i] ?? null;
        });
        affected += 1;
      }
      return { affectedRows: affected };
    }

    if ((m = /^DELETE FROM (\w+) WHERE (.+)$/.exec(sql))) {
      const t = this.table(m[1]!);
      const { conds } = this.parseWhere(t, m[2], 0);
      const before = t.rows.length;
      t.rows = t.rows.filter((r) => !this.matches(r, conds, params));
      return { affectedRows: before - t.rows.length };
    }

    throw new Error(`unsupported statement: ${sql}`);
  }

  port(): SqlPort {
    return {
      query: async (sql, params = []) => {
        const r = this.run(sql, params);
        if (!Array.isArray(r)) throw new Error('query() used for a write');
        return r;
      },
      exec: async (sql, params = []) => {
        const r = this.run(sql, params);
        if (Array.isArray(r)) throw new Error('exec() used for a read');
        return r.affectedRows;
      },
    };
  }

  /** Shape the @forge/sql stub expects. */
  engine(): { query(sql: string, params: unknown[]): Promise<unknown> } {
    return { query: async (sql, params) => this.run(sql, params as SqlValue[]) };
  }

  count(table: string): number {
    return this.table(table).rows.length;
  }
}
