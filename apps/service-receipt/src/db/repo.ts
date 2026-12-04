// RepoPort over Forge SQL (ARCHITECTURE.md section 4). Every statement is one call with bound
// parameters and uses only: SELECT cols FROM t WHERE a = ? [AND b IN (?, ...)] [ORDER BY] [LIMIT],
// INSERT [IGNORE] ... VALUES ... [ON DUPLICATE KEY UPDATE c = VALUES(c)], UPDATE ... WHERE, and
// DELETE ... WHERE. No joins and no literals in WHERE, so test/fakes/sqlFake.ts can execute the
// exact same statements against the schema in migrations.ts.
//
// Writes are idempotent upserts keyed by stable ids. Writes that move money are guarded by the
// row's previous values (updateLine) and by the per-invoice KVS lock the use cases hold.
import { ALL_RULE_IDS } from '../core/rules/index';
import { hashId } from '../core/ids';
import type {
  Cents,
  EvidenceRef,
  FairPayItem,
  FairPayKind,
  InvoiceSnapshot,
  InvoiceState,
  LedgerEntry,
  LineRecord,
  Milestone,
  RosterEntry,
  RuleId,
  SkippedRow,
  Verdict,
  VerdictStatus,
} from '../core/types';
import type {
  AuditEvent,
  InvoiceRow,
  InvoiceSource,
  PersonRef,
  RepoPort,
  SowRecord,
  StoredRelease,
} from '../ports';
import {
  bool,
  clip,
  fromSqlDate,
  fromSqlDateTime,
  fromSqlDateTimeOrNull,
  int,
  intOrUndef,
  marks,
  parseJson,
  strOrUndef,
  toSqlDateTime,
  type SqlPort,
  type SqlRow,
  type SqlValue,
} from './sql';

const FAIR_PAY_KIND_ORDER: readonly FairPayKind[] = [
  'REVIEWED_LINKED_PR',
  'COMMENTED_ON_SIBLING',
  'MENTIONED_ON_TICKET',
  'REOPENED_IN_PERIOD',
  'LINKED_PAGE',
];

/** Rows per multi-row INSERT (the request limit is 1 MiB; 50 lines stay far below it). */
const BATCH = 50;

const LINE_COLS = [
  'id', 'invoice_id', 'line_no', 'kind', 'person_key', 'role', 'ticket_key', 'milestone_id', 'minutes', 'rate_cents',
  'invoiced_cents', 'released_cents', 'held_cents', 'disputed_cents', 'credited_cents', 'state', 'description',
] as const;

const INVOICE_COLS = [
  'id', 'vendor_id', 'sow_id', 'invoice_number', 'issue_key', 'period_start', 'period_end', 'state', 'source', 'csv_sha256',
  'submitted_at', 'matched_at', 'closed_at', 'match_seq', 'lines_total', 'lines_done', 'created_by', 'recheck_at', 'demo',
] as const;

function upsertSql(table: string, cols: readonly string[], keyCols: readonly string[], rows: number, ignore = false): string {
  const values = Array.from({ length: rows }, () => `(${marks(cols.length)})`).join(', ');
  const head = `INSERT ${ignore ? 'IGNORE ' : ''}INTO ${table} (${cols.join(', ')}) VALUES ${values}`;
  if (ignore) return head;
  const updates = cols.filter((c) => !keyCols.includes(c)).map((c) => `${c} = VALUES(${c})`);
  return updates.length ? `${head} ON DUPLICATE KEY UPDATE ${updates.join(', ')}` : head;
}

async function insertMany(
  sql: SqlPort,
  table: string,
  cols: readonly string[],
  keyCols: readonly string[],
  rows: SqlValue[][],
  ignore = false,
): Promise<void> {
  for (let i = 0; i < rows.length; i += BATCH) {
    const chunk = rows.slice(i, i + BATCH);
    await sql.exec(upsertSql(table, cols, keyCols, chunk.length, ignore), chunk.flat());
  }
}

const opt = (v: string | number | undefined | null): SqlValue => (v === undefined ? null : v);

function lineValues(invoiceId: string, l: LineRecord): SqlValue[] {
  return [
    l.id, invoiceId, l.lineNo, l.kind, opt(l.personKey), opt(l.role), opt(l.ticketKey), opt(l.milestoneId), opt(l.minutes),
    opt(l.rateCents), l.invoicedCents, l.releasedCents, l.heldCents, l.disputedCents, l.creditedCents, l.state,
    clip(l.description, 255),
  ];
}

function lineFromRow(r: SqlRow): LineRecord {
  const line: LineRecord = {
    id: String(r['id']),
    lineNo: int(r['line_no']),
    kind: r['kind'] === 'MILESTONE' ? 'MILESTONE' : 'TM',
    invoicedCents: int(r['invoiced_cents']) as Cents,
    description: String(r['description'] ?? ''),
    state: String(r['state']) as LineRecord['state'],
    releasedCents: int(r['released_cents']) as Cents,
    heldCents: int(r['held_cents']) as Cents,
    disputedCents: int(r['disputed_cents']) as Cents,
    creditedCents: int(r['credited_cents']) as Cents,
    verdicts: [],
    fairPay: [],
  };
  const person = strOrUndef(r['person_key']);
  const role = strOrUndef(r['role']);
  const ticket = strOrUndef(r['ticket_key']);
  const milestone = strOrUndef(r['milestone_id']);
  const minutes = intOrUndef(r['minutes']);
  const rate = intOrUndef(r['rate_cents']);
  if (person !== undefined) line.personKey = person;
  if (role !== undefined) line.role = role;
  if (ticket !== undefined) line.ticketKey = ticket;
  if (milestone !== undefined) line.milestoneId = milestone;
  if (minutes !== undefined) line.minutes = minutes;
  if (rate !== undefined) line.rateCents = rate as Cents;
  return line;
}

function invoiceRowFrom(r: SqlRow): InvoiceRow {
  return {
    header: {
      invoiceId: String(r['id']),
      vendorId: String(r['vendor_id']),
      invoiceNumber: String(r['invoice_number']),
      periodStart: fromSqlDate(r['period_start']),
      periodEnd: fromSqlDate(r['period_end']),
      // An invoice without a submission instant is ordered as the earliest (REV-3: fails closed).
      submittedAt: fromSqlDateTimeOrNull(r['submitted_at']) ?? '',
    },
    state: String(r['state']) as InvoiceState,
    sowId: String(r['sow_id']),
    issueKey: strOrUndef(r['issue_key']) ?? null,
    source: String(r['source']) as InvoiceSource,
    csvSha256: String(r['csv_sha256']),
    matchSeq: int(r['match_seq']),
    linesTotal: int(r['lines_total']),
    linesDone: int(r['lines_done']),
    createdBy: strOrUndef(r['created_by']) ?? null,
    matchedAt: fromSqlDateTimeOrNull(r['matched_at']),
    closedAt: fromSqlDateTimeOrNull(r['closed_at']),
    demo: bool(r['demo']),
  };
}

const ruleOrder = (id: string): number => {
  const i = ALL_RULE_IDS.indexOf(id as RuleId);
  return i < 0 ? ALL_RULE_IDS.length : i;
};

function verdictFromRow(r: SqlRow): Verdict {
  return {
    rule: String(r['rule']) as RuleId,
    status: String(r['status']) as VerdictStatus,
    atIssueCents: int(r['at_issue_cents']) as Cents,
    message: String(r['message'] ?? ''),
    evidence: parseJson<EvidenceRef[]>(r['evidence_json'], []),
  };
}

function fairPayFromRow(r: SqlRow): FairPayItem {
  return {
    id: String(r['id']),
    kind: String(r['kind']) as FairPayKind,
    source: r['source'] === 'graph' ? 'graph' : 'jira',
    summary: String(r['summary'] ?? ''),
    evidence: parseJson<EvidenceRef[]>(r['evidence_json'], []),
    state: String(r['state']) as FairPayItem['state'],
  };
}

function fairPayOrder(a: FairPayItem, b: FairPayItem): number {
  const k = FAIR_PAY_KIND_ORDER.indexOf(a.kind) - FAIR_PAY_KIND_ORDER.indexOf(b.kind);
  if (k !== 0) return k;
  const ra = a.evidence[0]?.ref ?? '';
  const rb = b.evidence[0]?.ref ?? '';
  return ra < rb ? -1 : ra > rb ? 1 : 0;
}

export function contestId(lineId: string): string {
  return hashId(['contest', lineId]);
}

export function ledgerId(lineId: string, releaseId: string): string {
  return hashId([lineId, releaseId]);
}

export function createRepo(sql: SqlPort): RepoPort {
  async function snapshots(rows: SqlRow[]): Promise<InvoiceSnapshot[]> {
    if (rows.length === 0) return [];
    const invRows = rows.map(invoiceRowFrom);
    const ids = invRows.map((r) => r.header.invoiceId);
    const inIds = `(${marks(ids.length)})`;
    const [lineRows, verdictRows, fairRows, contestRows] = await Promise.all([
      sql.query(`SELECT ${LINE_COLS.join(', ')} FROM invoice_lines WHERE invoice_id IN ${inIds} ORDER BY line_no`, ids),
      sql.query(`SELECT line_id, rule, status, at_issue_cents, message, evidence_json FROM line_verdicts WHERE invoice_id IN ${inIds}`, ids),
      sql.query(`SELECT id, line_id, kind, source, summary, evidence_json, state FROM fair_pay_items WHERE invoice_id IN ${inIds}`, ids),
      sql.query(`SELECT line_id, state, opened_at FROM contests WHERE invoice_id IN ${inIds}`, ids),
    ]);
    const verdicts = new Map<string, Verdict[]>();
    for (const r of verdictRows) {
      const k = String(r['line_id']);
      verdicts.set(k, [...(verdicts.get(k) ?? []), verdictFromRow(r)]);
    }
    const fair = new Map<string, FairPayItem[]>();
    for (const r of fairRows) {
      const k = String(r['line_id']);
      fair.set(k, [...(fair.get(k) ?? []), fairPayFromRow(r)]);
    }
    const contests = new Map<string, LineRecord['contest']>();
    for (const r of contestRows) {
      contests.set(String(r['line_id']), { state: String(r['state']) as 'OPEN' | 'UPHELD' | 'REJECTED', openedAt: fromSqlDateTime(r['opened_at']) });
    }
    const byInvoice = new Map<string, LineRecord[]>();
    for (const r of lineRows) {
      const line = lineFromRow(r);
      line.verdicts = (verdicts.get(line.id) ?? []).sort((a, b) => ruleOrder(a.rule) - ruleOrder(b.rule));
      line.fairPay = (fair.get(line.id) ?? []).sort(fairPayOrder);
      const c = contests.get(line.id);
      if (c) line.contest = c;
      const inv = String(r['invoice_id']);
      byInvoice.set(inv, [...(byInvoice.get(inv) ?? []), line]);
    }
    return invRows.map((row) => ({
      header: row.header,
      state: row.state,
      lines: (byInvoice.get(row.header.invoiceId) ?? []).sort((a, b) => a.lineNo - b.lineNo),
    }));
  }

  async function sowFromRow(r: SqlRow): Promise<SowRecord> {
    const id = String(r['id']);
    const [rates, roster, milestones] = await Promise.all([
      sql.query('SELECT role, rate_cents FROM sow_rates WHERE sow_id = ?', [id]),
      sql.query('SELECT person_key, display_name, role, account_id, alias, active_from, active_to FROM sow_roster WHERE sow_id = ? ORDER BY person_key', [id]),
      sql.query('SELECT id, name, fee_cents, jql, comparator, threshold FROM sow_milestones WHERE sow_id = ? ORDER BY id', [id]),
    ]);
    const scope = parseJson<{ projects?: unknown; epics?: unknown }>(r['scope_json'], {});
    const strings = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
    // Own-property map: a role such as "constructor" must be a plain key (REV-7).
    const rateMap: Record<string, Cents> = Object.create(null) as Record<string, Cents>;
    for (const x of rates) rateMap[String(x['role'])] = int(x['rate_cents']) as Cents;
    const rosterEntries: RosterEntry[] = roster.map((x) => {
      const e: RosterEntry = { personKey: String(x['person_key']), role: String(x['role']), activeFrom: fromSqlDate(x['active_from']) };
      const acc = strOrUndef(x['account_id']);
      const to = x['active_to'] === null || x['active_to'] === undefined ? undefined : fromSqlDate(x['active_to']);
      if (acc !== undefined) e.accountId = acc;
      if (to !== undefined) e.activeTo = to;
      return e;
    });
    const people: PersonRef[] = roster.map((x) => {
      const p: PersonRef = { personKey: String(x['person_key']), displayName: String(x['display_name']) };
      const acc = strOrUndef(x['account_id']);
      const alias = strOrUndef(x['alias']);
      if (acc !== undefined) p.accountId = acc;
      if (alias !== undefined) p.alias = alias;
      return p;
    });
    const ms: Milestone[] = milestones.map((x) => ({
      id: String(x['id']),
      feeCents: int(x['fee_cents']) as Cents,
      jql: String(x['jql']),
      comparator: String(x['comparator']) as Milestone['comparator'],
      threshold: int(x['threshold']),
    }));
    const rec: SowRecord = {
      sow: {
        id,
        capCents: int(r['cap_cents']) as Cents,
        graceDays: int(r['grace_days']),
        scope: { projects: strings(scope.projects), epics: strings(scope.epics) },
        rates: rateMap,
        roster: rosterEntries,
        milestones: ms,
      },
      vendorId: String(r['vendor_id']),
      name: String(r['name']),
      activeFrom: fromSqlDate(r['active_from']),
      people,
      demo: bool(r['demo']),
    };
    if (r['active_to'] !== null && r['active_to'] !== undefined) rec.activeTo = fromSqlDate(r['active_to']);
    return rec;
  }

  function storedReleaseFrom(r: SqlRow): StoredRelease {
    const parts = parseJson<{ lineId: string; amountCents: number; fromState: LineRecord['state']; fromHeld: number }[]>(r['parts_json'], []);
    return {
      release: {
        id: String(r['id']),
        invoiceId: String(r['invoice_id']),
        seq: int(r['seq']),
        releasedCents: int(r['released_cents']) as Cents,
        lineIds: parts.map((p) => p.lineId),
        at: fromSqlDateTime(r['created_at']),
        parts: parts.map((p) => ({ lineId: p.lineId, amountCents: p.amountCents as Cents })),
      },
      state: r['state'] === 'DONE' ? 'DONE' : 'PENDING',
      actor: String(r['actor']),
      guards: parts.map((p) => ({ lineId: p.lineId, fromState: p.fromState, fromHeld: p.fromHeld })),
    };
  }

  const repo: RepoPort = {
    async vendorForContact(accountId) {
      const rows = await sql.query('SELECT vendor_id FROM vendor_contacts WHERE account_id = ? ORDER BY vendor_id LIMIT 1', [accountId]);
      const first = rows[0];
      return first ? repo.getVendor(String(first['vendor_id'])) : null;
    },

    async getVendor(vendorId) {
      const rows = await sql.query('SELECT id, name, demo FROM vendors WHERE id = ?', [vendorId]);
      const r = rows[0];
      return r ? { id: String(r['id']), name: String(r['name']), demo: bool(r['demo']) } : null;
    },

    async activeSow(vendorId, on) {
      const rows = await sql.query(
        'SELECT id, vendor_id, name, cap_cents, grace_days, scope_json, active_from, active_to, demo FROM sows WHERE vendor_id = ? ORDER BY active_from DESC',
        [vendorId],
      );
      const hit = rows.find((r) => {
        const from = fromSqlDate(r['active_from']);
        const to = r['active_to'] === null || r['active_to'] === undefined ? null : fromSqlDate(r['active_to']);
        return from <= on && (to === null || on <= to);
      });
      return hit ? sowFromRow(hit) : null;
    },

    async getSow(sowId) {
      const rows = await sql.query(
        'SELECT id, vendor_id, name, cap_cents, grace_days, scope_json, active_from, active_to, demo FROM sows WHERE id = ?',
        [sowId],
      );
      return rows[0] ? sowFromRow(rows[0]) : null;
    },

    async saveVendor(v, at) {
      await sql.exec(upsertSql('vendors', ['id', 'name', 'demo', 'created_at'], ['id', 'created_at'], 1), [
        v.id, clip(v.name, 120), v.demo ? 1 : 0, toSqlDateTime(at),
      ]);
    },

    async addVendorContact(vendorId, accountId, demo) {
      await sql.exec(upsertSql('vendor_contacts', ['vendor_id', 'account_id', 'demo'], ['vendor_id', 'account_id'], 1), [vendorId, accountId, demo ? 1 : 0]);
    },

    async saveSow(s) {
      const id = s.sow.id;
      await sql.exec(
        upsertSql('sows', ['id', 'vendor_id', 'name', 'cap_cents', 'grace_days', 'scope_json', 'active_from', 'active_to', 'demo'], ['id'], 1),
        [id, s.vendorId, clip(s.name, 120), s.sow.capCents, s.sow.graceDays, JSON.stringify(s.sow.scope), s.activeFrom, opt(s.activeTo), s.demo ? 1 : 0],
      );
      await sql.exec('DELETE FROM sow_rates WHERE sow_id = ?', [id]);
      await sql.exec('DELETE FROM sow_roster WHERE sow_id = ?', [id]);
      await sql.exec('DELETE FROM sow_milestones WHERE sow_id = ?', [id]);
      const rates = Object.keys(s.sow.rates).map((role) => [id, role, s.sow.rates[role]!] as SqlValue[]);
      await insertMany(sql, 'sow_rates', ['sow_id', 'role', 'rate_cents'], ['sow_id', 'role'], rates);
      const people = new Map(s.people.map((p) => [p.personKey, p]));
      const roster = s.sow.roster.map((e): SqlValue[] => {
        const p = people.get(e.personKey);
        return [id, e.personKey, clip(p?.displayName ?? e.personKey, 120), e.role, opt(e.accountId ?? p?.accountId), opt(p?.alias), e.activeFrom, opt(e.activeTo)];
      });
      await insertMany(sql, 'sow_roster', ['sow_id', 'person_key', 'display_name', 'role', 'account_id', 'alias', 'active_from', 'active_to'], ['sow_id', 'person_key'], roster);
      const ms = s.sow.milestones.map((m): SqlValue[] => [m.id, id, clip(m.id, 120), m.feeCents, m.jql, m.comparator, m.threshold]);
      await insertMany(sql, 'sow_milestones', ['id', 'sow_id', 'name', 'fee_cents', 'jql', 'comparator', 'threshold'], ['sow_id', 'id'], ms);
    },

    async getInvoiceRow(invoiceId) {
      const rows = await sql.query(`SELECT ${INVOICE_COLS.join(', ')} FROM invoices WHERE id = ?`, [invoiceId]);
      return rows[0] ? invoiceRowFrom(rows[0]) : null;
    },

    async invoiceForIssue(issueKey) {
      const rows = await sql.query(`SELECT ${INVOICE_COLS.join(', ')} FROM invoices WHERE issue_key = ? ORDER BY submitted_at DESC LIMIT 1`, [issueKey]);
      return rows[0] ? invoiceRowFrom(rows[0]) : null;
    },

    async getInvoice(invoiceId) {
      const rows = await sql.query(`SELECT ${INVOICE_COLS.join(', ')} FROM invoices WHERE id = ?`, [invoiceId]);
      const [snap] = await snapshots(rows);
      return snap ?? null;
    },

    async listVendorInvoices(vendorId) {
      const rows = await sql.query(`SELECT ${INVOICE_COLS.join(', ')} FROM invoices WHERE vendor_id = ? ORDER BY submitted_at`, [vendorId]);
      return snapshots(rows);
    },

    async invoicesForTicket(ticketKey) {
      const rows = await sql.query('SELECT invoice_id FROM invoice_lines WHERE ticket_key = ?', [ticketKey]);
      return [...new Set(rows.map((r) => String(r['invoice_id'])))];
    },

    async saveInvoiceRow(row) {
      const h = row.header;
      await sql.exec(upsertSql('invoices', INVOICE_COLS, ['id'], 1), [
        h.invoiceId, h.vendorId, row.sowId, clip(h.invoiceNumber, 60), row.issueKey, h.periodStart, h.periodEnd, row.state,
        row.source, row.csvSha256, h.submittedAt ? toSqlDateTime(h.submittedAt) : null,
        row.matchedAt ? toSqlDateTime(row.matchedAt) : null, row.closedAt ? toSqlDateTime(row.closedAt) : null,
        row.matchSeq, row.linesTotal, row.linesDone, row.createdBy, null, row.demo ? 1 : 0,
      ]);
    },

    async setInvoiceState(invoiceId, from, to, extra = {}) {
      const sets = ['state = ?'];
      const params: SqlValue[] = [to];
      if (extra.matchSeq !== undefined) {
        sets.push('match_seq = ?');
        params.push(extra.matchSeq);
      }
      if (extra.linesDone !== undefined) {
        sets.push('lines_done = ?');
        params.push(extra.linesDone);
      }
      if (extra.matchedAt !== undefined) {
        sets.push('matched_at = ?');
        params.push(extra.matchedAt === null ? null : toSqlDateTime(extra.matchedAt));
      }
      const n = await sql.exec(`UPDATE invoices SET ${sets.join(', ')} WHERE id = ? AND state = ?`, [...params, invoiceId, from]);
      return n > 0;
    },

    async setLinesDone(invoiceId, linesDone) {
      await sql.exec('UPDATE invoices SET lines_done = ? WHERE id = ?', [linesDone, invoiceId]);
    },

    async saveSource(invoiceId, csv, skipped) {
      await sql.exec(upsertSql('invoice_sources', ['invoice_id', 'csv', 'skipped_json'], ['invoice_id'], 1), [invoiceId, csv, JSON.stringify(skipped)]);
    },

    async getSource(invoiceId) {
      const rows = await sql.query('SELECT csv, skipped_json FROM invoice_sources WHERE invoice_id = ?', [invoiceId]);
      const r = rows[0];
      return r ? { csv: String(r['csv']), skipped: parseJson<SkippedRow[]>(r['skipped_json'], []) } : null;
    },

    async replaceLines(invoiceId, lines) {
      await sql.exec('DELETE FROM line_verdicts WHERE invoice_id = ?', [invoiceId]);
      await sql.exec('DELETE FROM fair_pay_items WHERE invoice_id = ?', [invoiceId]);
      await sql.exec('DELETE FROM invoice_lines WHERE invoice_id = ?', [invoiceId]);
      await insertMany(sql, 'invoice_lines', LINE_COLS, ['id'], lines.map((l) => lineValues(invoiceId, l)));
    },

    async updateLine(invoiceId, next, expected) {
      const n = await sql.exec(
        'UPDATE invoice_lines SET state = ?, released_cents = ?, held_cents = ?, disputed_cents = ?, credited_cents = ? WHERE id = ? AND invoice_id = ? AND state = ? AND held_cents = ?',
        [next.state, next.releasedCents, next.heldCents, next.disputedCents, next.creditedCents, next.id, invoiceId, expected.state, expected.heldCents],
      );
      return n > 0;
    },

    async saveVerdicts(invoiceId, lineId, verdicts, matchSeq) {
      await sql.exec('DELETE FROM line_verdicts WHERE line_id = ?', [lineId]);
      const rows = verdicts.map((v): SqlValue[] => [
        lineId, invoiceId, v.rule, v.status, v.atIssueCents, clip(v.message, 400), JSON.stringify(v.evidence), matchSeq,
      ]);
      await insertMany(
        sql,
        'line_verdicts',
        ['line_id', 'invoice_id', 'rule', 'status', 'at_issue_cents', 'message', 'evidence_json', 'match_seq'],
        ['line_id', 'rule'],
        rows,
      );
    },

    async saveFairPay(invoiceId, lineId, items) {
      await sql.exec('DELETE FROM fair_pay_items WHERE line_id = ?', [lineId]);
      const rows = items.map((f): SqlValue[] => [f.id, lineId, invoiceId, f.kind, f.source, clip(f.summary, 400), JSON.stringify(f.evidence), f.state]);
      await insertMany(sql, 'fair_pay_items', ['id', 'line_id', 'invoice_id', 'kind', 'source', 'summary', 'evidence_json', 'state'], ['id'], rows);
    },

    async resetVendorData(vendorId) {
      const invoices = (await sql.query('SELECT id FROM invoices WHERE vendor_id = ?', [vendorId])).map((r) => String(r['id']));
      for (const id of invoices) {
        for (const table of ['invoice_sources', 'invoice_lines', 'line_verdicts', 'fair_pay_items', 'releases', 'export_batches', 'audit_events']) {
          await sql.exec(`DELETE FROM ${table} WHERE invoice_id = ?`, [id]);
        }
      }
      for (const table of ['ledger', 'contests', 'arrears', 'invoices']) await sql.exec(`DELETE FROM ${table} WHERE vendor_id = ?`, [vendorId]);
      const sows = (await sql.query('SELECT id FROM sows WHERE vendor_id = ?', [vendorId])).map((r) => String(r['id']));
      for (const id of sows) for (const table of ['sow_rates', 'sow_roster', 'sow_milestones']) await sql.exec(`DELETE FROM ${table} WHERE sow_id = ?`, [id]);
      await sql.exec('DELETE FROM sows WHERE vendor_id = ?', [vendorId]);
      await sql.exec('DELETE FROM vendor_contacts WHERE vendor_id = ?', [vendorId]);
      await sql.exec('DELETE FROM vendors WHERE id = ?', [vendorId]);
      return { invoices: invoices.length };
    },

    async saveContest(c) {
      await sql.exec(
        upsertSql('contests', ['id', 'line_id', 'invoice_id', 'vendor_id', 'state', 'vendor_note', 'evidence_json', 'opened_at'], ['id', 'opened_at'], 1),
        [contestId(c.lineId), c.lineId, c.invoiceId, c.vendorId, c.state, c.note, '[]', toSqlDateTime(c.openedAt)],
      );
    },

    async ledgerForVendor(vendorId) {
      const rows = await sql.query(
        'SELECT invoice_id, line_id, ticket_key, person_key, milestone_id, period_start, period_end, paid_cents FROM ledger WHERE vendor_id = ?',
        [vendorId],
      );
      return rows.map((r): LedgerEntry => {
        const e: LedgerEntry = {
          invoiceId: String(r['invoice_id']),
          lineId: String(r['line_id']),
          periodStart: fromSqlDate(r['period_start']),
          periodEnd: fromSqlDate(r['period_end']),
          paidCents: int(r['paid_cents']) as Cents,
        };
        const t = strOrUndef(r['ticket_key']);
        const p = strOrUndef(r['person_key']);
        const m = strOrUndef(r['milestone_id']);
        if (t !== undefined) e.ticketKey = t;
        if (p !== undefined) e.personKey = p;
        if (m !== undefined) e.milestoneId = m;
        return e;
      });
    },

    async insertLedger(vendorId, releaseId, entries, paidAt, demo) {
      const rows = entries.map((e): SqlValue[] => [
        ledgerId(e.lineId, releaseId), vendorId, e.invoiceId, e.lineId, opt(e.ticketKey), opt(e.personKey), opt(e.milestoneId),
        e.periodStart, e.periodEnd, null, e.paidCents, toSqlDateTime(paidAt), demo ? 1 : 0,
      ]);
      await insertMany(
        sql,
        'ledger',
        ['id', 'vendor_id', 'invoice_id', 'line_id', 'ticket_key', 'person_key', 'milestone_id', 'period_start', 'period_end', 'minutes', 'paid_cents', 'paid_at', 'demo'],
        ['id'],
        rows,
        true,
      );
    },

    async insertRelease(r) {
      const parts = (r.release.parts ?? []).map((p, i) => ({
        lineId: p.lineId,
        amountCents: p.amountCents,
        fromState: r.guards[i]?.fromState,
        fromHeld: r.guards[i]?.fromHeld,
      }));
      await sql.exec(
        upsertSql('releases', ['id', 'invoice_id', 'seq', 'kind', 'state', 'released_cents', 'line_count', 'parts_json', 'actor', 'created_at'], ['id'], 1, true),
        [r.release.id, r.release.invoiceId, r.release.seq, 'RELEASE', r.state, r.release.releasedCents, r.release.lineIds.length, JSON.stringify(parts), r.actor, toSqlDateTime(r.release.at)],
      );
    },

    async markReleaseDone(releaseId) {
      await sql.exec('UPDATE releases SET state = ? WHERE id = ?', ['DONE', releaseId]);
    },

    async pendingRelease(invoiceId) {
      const rows = await sql.query(
        'SELECT id, invoice_id, seq, state, released_cents, parts_json, actor, created_at FROM releases WHERE invoice_id = ? AND state = ? ORDER BY seq LIMIT 1',
        [invoiceId, 'PENDING'],
      );
      return rows[0] ? storedReleaseFrom(rows[0]) : null;
    },

    async countReleases(invoiceId) {
      const rows = await sql.query('SELECT COUNT(*) AS n FROM releases WHERE invoice_id = ?', [invoiceId]);
      return rows[0] ? int(rows[0]['n']) : 0;
    },

    async appendAudit(e: AuditEvent) {
      await sql.exec(
        upsertSql('audit_events', ['id', 'at', 'actor', 'actor_type', 'invoice_id', 'line_id', 'event', 'detail_json'], ['id'], 1, true),
        [e.id, toSqlDateTime(e.at), e.actor, e.actorType, opt(e.invoiceId), opt(e.lineId), clip(e.event, 40), JSON.stringify(e.detail)],
      );
    },
  };
  return repo;
}
