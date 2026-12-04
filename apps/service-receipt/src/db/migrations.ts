// Forge SQL schema (ARCHITECTURE.md section 4, docs/SHARED.md section 4).
// One DDL statement per entry, CREATE TABLE IF NOT EXISTS with inline indexes, append-only: an
// entry is never edited after it has been deployed; changes are new entries. No foreign keys, no
// transactions, no AUTO_INCREMENT/AUTO_RANDOM: every key is a VARCHAR id derived from stable
// hashes, so no id ever loses precision in JSON (SHARED.md section 14).
//
// This file has no @forge/* import so the offline tests (and the SQL fake) can read the list.
// The runner that talks to Forge SQL is src/db/migrate.ts.

export interface Migration {
  name: string;
  sql: string;
}

const ID = 'VARCHAR(40)';
const ACCOUNT = 'VARCHAR(128)';

export const MIGRATIONS: readonly Migration[] = [
  {
    name: 'v001_vendors',
    sql: `CREATE TABLE IF NOT EXISTS vendors (id ${ID} NOT NULL, name VARCHAR(120) NOT NULL, demo TINYINT NOT NULL, created_at DATETIME(3) NOT NULL, PRIMARY KEY (id))`,
  },
  {
    name: 'v002_vendor_contacts',
    sql: `CREATE TABLE IF NOT EXISTS vendor_contacts (vendor_id ${ID} NOT NULL, account_id ${ACCOUNT} NOT NULL, demo TINYINT NOT NULL, PRIMARY KEY (vendor_id, account_id), INDEX idx_vc_account (account_id))`,
  },
  {
    name: 'v003_sows',
    sql: `CREATE TABLE IF NOT EXISTS sows (id ${ID} NOT NULL, vendor_id ${ID} NOT NULL, name VARCHAR(120) NOT NULL, cap_cents BIGINT NOT NULL, grace_days INT NOT NULL, scope_json TEXT NOT NULL, active_from DATE NOT NULL, active_to DATE NULL, demo TINYINT NOT NULL, PRIMARY KEY (id), INDEX idx_sows_vendor (vendor_id))`,
  },
  {
    name: 'v004_sow_rates',
    sql: `CREATE TABLE IF NOT EXISTS sow_rates (sow_id ${ID} NOT NULL, role VARCHAR(60) NOT NULL, rate_cents BIGINT NOT NULL, PRIMARY KEY (sow_id, role))`,
  },
  {
    name: 'v005_sow_roster',
    sql: `CREATE TABLE IF NOT EXISTS sow_roster (sow_id ${ID} NOT NULL, person_key VARCHAR(80) NOT NULL, display_name VARCHAR(120) NOT NULL, role VARCHAR(60) NOT NULL, account_id ${ACCOUNT} NULL, alias VARCHAR(80) NULL, active_from DATE NOT NULL, active_to DATE NULL, PRIMARY KEY (sow_id, person_key))`,
  },
  {
    name: 'v006_sow_milestones',
    sql: `CREATE TABLE IF NOT EXISTS sow_milestones (id VARCHAR(80) NOT NULL, sow_id ${ID} NOT NULL, name VARCHAR(120) NOT NULL, fee_cents BIGINT NOT NULL, jql TEXT NOT NULL, comparator VARCHAR(2) NOT NULL, threshold INT NOT NULL, PRIMARY KEY (sow_id, id))`,
  },
  {
    name: 'v007_invoices',
    sql: `CREATE TABLE IF NOT EXISTS invoices (id ${ID} NOT NULL, vendor_id ${ID} NOT NULL, sow_id ${ID} NOT NULL, invoice_number VARCHAR(60) NOT NULL, issue_key VARCHAR(30) NULL, period_start DATE NOT NULL, period_end DATE NOT NULL, state VARCHAR(20) NOT NULL, source VARCHAR(12) NOT NULL, csv_sha256 CHAR(64) NOT NULL, submitted_at DATETIME(3) NULL, matched_at DATETIME(3) NULL, closed_at DATETIME(3) NULL, match_seq INT NOT NULL, lines_total INT NOT NULL, lines_done INT NOT NULL, created_by ${ACCOUNT} NULL, recheck_at DATETIME(3) NULL, demo TINYINT NOT NULL, PRIMARY KEY (id), UNIQUE KEY uq_invoices_vendor_number (vendor_id, invoice_number), INDEX idx_invoices_issue (issue_key))`,
  },
  {
    name: 'v008_invoice_sources',
    sql: `CREATE TABLE IF NOT EXISTS invoice_sources (invoice_id ${ID} NOT NULL, csv MEDIUMTEXT NOT NULL, skipped_json TEXT NOT NULL, PRIMARY KEY (invoice_id))`,
  },
  {
    name: 'v009_invoice_lines',
    sql: `CREATE TABLE IF NOT EXISTS invoice_lines (id ${ID} NOT NULL, invoice_id ${ID} NOT NULL, line_no INT NOT NULL, kind VARCHAR(10) NOT NULL, person_key VARCHAR(80) NULL, role VARCHAR(60) NULL, ticket_key VARCHAR(30) NULL, milestone_id VARCHAR(80) NULL, minutes INT NULL, rate_cents BIGINT NULL, invoiced_cents BIGINT NOT NULL, released_cents BIGINT NOT NULL, held_cents BIGINT NOT NULL, disputed_cents BIGINT NOT NULL, credited_cents BIGINT NOT NULL, state VARCHAR(12) NOT NULL, description VARCHAR(255) NOT NULL, PRIMARY KEY (id), INDEX idx_lines_invoice (invoice_id, line_no), INDEX idx_lines_ticket (ticket_key))`,
  },
  {
    name: 'v010_line_verdicts',
    sql: `CREATE TABLE IF NOT EXISTS line_verdicts (line_id ${ID} NOT NULL, invoice_id ${ID} NOT NULL, rule VARCHAR(24) NOT NULL, status VARCHAR(12) NOT NULL, at_issue_cents BIGINT NOT NULL, message VARCHAR(400) NOT NULL, evidence_json TEXT NOT NULL, match_seq INT NOT NULL, PRIMARY KEY (line_id, rule), INDEX idx_verdicts_invoice (invoice_id))`,
  },
  {
    name: 'v011_ledger',
    sql: `CREATE TABLE IF NOT EXISTS ledger (id ${ID} NOT NULL, vendor_id ${ID} NOT NULL, invoice_id ${ID} NOT NULL, line_id ${ID} NOT NULL, ticket_key VARCHAR(30) NULL, person_key VARCHAR(80) NULL, milestone_id VARCHAR(80) NULL, period_start DATE NOT NULL, period_end DATE NOT NULL, minutes INT NULL, paid_cents BIGINT NOT NULL, paid_at DATETIME(3) NOT NULL, demo TINYINT NOT NULL, PRIMARY KEY (id), INDEX idx_ledger_vendor (vendor_id, ticket_key, person_key))`,
  },
  {
    name: 'v012_fair_pay_items',
    sql: `CREATE TABLE IF NOT EXISTS fair_pay_items (id ${ID} NOT NULL, line_id ${ID} NOT NULL, invoice_id ${ID} NOT NULL, kind VARCHAR(24) NOT NULL, source VARCHAR(8) NOT NULL, summary VARCHAR(400) NOT NULL, evidence_json TEXT NOT NULL, state VARCHAR(10) NOT NULL, decided_by ${ACCOUNT} NULL, decided_at DATETIME(3) NULL, PRIMARY KEY (id), INDEX idx_fairpay_line (line_id), INDEX idx_fairpay_invoice (invoice_id))`,
  },
  {
    name: 'v013_contests',
    sql: `CREATE TABLE IF NOT EXISTS contests (id ${ID} NOT NULL, line_id ${ID} NOT NULL, invoice_id ${ID} NOT NULL, vendor_id ${ID} NOT NULL, state VARCHAR(10) NOT NULL, vendor_note TEXT NOT NULL, evidence_json TEXT NOT NULL, opened_at DATETIME(3) NOT NULL, answered_at DATETIME(3) NULL, answered_by ${ACCOUNT} NULL, PRIMARY KEY (id), INDEX idx_contests_vendor (vendor_id, state), INDEX idx_contests_invoice (invoice_id))`,
  },
  {
    name: 'v014_arrears',
    sql: `CREATE TABLE IF NOT EXISTS arrears (id ${ID} NOT NULL, vendor_id ${ID} NOT NULL, side VARCHAR(6) NOT NULL, invoice_id ${ID} NOT NULL, line_id ${ID} NOT NULL, contest_id ${ID} NULL, opened_at DATETIME(3) NOT NULL, cleared_at DATETIME(3) NULL, PRIMARY KEY (id), INDEX idx_arrears_vendor (vendor_id, side, cleared_at))`,
  },
  {
    name: 'v015_releases',
    sql: `CREATE TABLE IF NOT EXISTS releases (id ${ID} NOT NULL, invoice_id ${ID} NOT NULL, seq INT NOT NULL, kind VARCHAR(12) NOT NULL, state VARCHAR(8) NOT NULL, released_cents BIGINT NOT NULL, line_count INT NOT NULL, parts_json MEDIUMTEXT NOT NULL, actor ${ACCOUNT} NOT NULL, created_at DATETIME(3) NOT NULL, PRIMARY KEY (id), UNIQUE KEY uq_releases_seq (invoice_id, seq))`,
  },
  {
    name: 'v016_export_batches',
    sql: `CREATE TABLE IF NOT EXISTS export_batches (id ${ID} NOT NULL, release_id ${ID} NOT NULL, invoice_id ${ID} NOT NULL, csv MEDIUMTEXT NOT NULL, sha256 CHAR(64) NOT NULL, created_at DATETIME(3) NOT NULL, PRIMARY KEY (id), INDEX idx_exports_invoice (invoice_id))`,
  },
  {
    name: 'v017_audit_events',
    sql: `CREATE TABLE IF NOT EXISTS audit_events (id ${ID} NOT NULL, at DATETIME(3) NOT NULL, actor ${ACCOUNT} NOT NULL, actor_type VARCHAR(10) NOT NULL, invoice_id ${ID} NULL, line_id ${ID} NULL, event VARCHAR(40) NOT NULL, detail_json TEXT NOT NULL, PRIMARY KEY (id), INDEX idx_audit_invoice (invoice_id, at))`,
  },
  {
    name: 'v018_seed_objects',
    sql: `CREATE TABLE IF NOT EXISTS seed_objects (kind VARCHAR(20) NOT NULL, ref VARCHAR(80) NOT NULL, payload MEDIUMTEXT NULL, created_at DATETIME(3) NOT NULL, PRIMARY KEY (kind, ref))`,
  },
];

/** Platform limit is 25 DDL statements per minute; SHARED.md section 4 keeps a release under 20. */
export const MAX_DDL_PER_RELEASE = 20;
