// SqlPort over @forge/sql. One statement per call; parameters are always bound, never spliced.
import { sql } from '@forge/sql';
import type { SqlPort, SqlRow, SqlValue } from './sql';

export const forgeSql: SqlPort = {
  async query(query: string, params: readonly SqlValue[] = []): Promise<SqlRow[]> {
    const res = await sql.prepare<SqlRow>(query).bindParams(...params).execute();
    return Array.isArray(res.rows) ? (res.rows as SqlRow[]) : [];
  },
  async exec(query: string, params: readonly SqlValue[] = []): Promise<number> {
    const res = await sql.prepare<{ affectedRows: number }>(query).bindParams(...params).execute();
    const rows = res.rows as unknown;
    if (rows && typeof rows === 'object' && !Array.isArray(rows) && 'affectedRows' in rows) {
      const n = (rows as { affectedRows: unknown }).affectedRows;
      return typeof n === 'number' ? n : Number(n) || 0;
    }
    return 0;
  },
};
