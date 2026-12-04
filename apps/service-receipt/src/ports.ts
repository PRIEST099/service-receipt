// Ports: the interfaces the use cases are written against. No @forge/* import here, so the use
// cases run with in-memory fakes and no Atlassian login (ARCHITECTURE.md section 10, item 7).
// The Forge adapters live in src/db, src/jira, src/platform; the in-memory fakes in test/fakes.
import type {
  CounterEvidenceInput,
  InvoiceHeader,
  InvoiceLine,
  InvoiceSnapshot,
  InvoiceState,
  IsoDate,
  IsoInstant,
  LedgerEntry,
  LineRecord,
  Release,
  SkippedRow,
  Sow,
  TicketEvidence,
  Verdict,
  FairPayItem,
} from './core/types';

/** The adapter's clock. Core never reads a clock; use cases pass `now()` in. */
export interface ClockPort {
  now(): IsoInstant;
}

export type QueueName = 'match-q' | 'migrate-q' | 'seed-q';

export interface QueuePort {
  /** At-least-once delivery; bodies carry ids only. */
  push(queue: QueueName, body: Record<string, string | number>, opts?: { delayInSeconds?: number }): Promise<void>;
}

/** KVS lock `lock:invoice:{id}` with its own expiry (FAIL_IF_EXISTS, SHARED.md section 5). */
export interface LockPort {
  acquire(key: string, ttlMs: number, owner: string): Promise<boolean>;
  release(key: string, owner: string): Promise<void>;
}

export type ActorType = 'user' | 'app' | 'simulated';

export interface Actor {
  accountId: string;
  type: ActorType;
}

export interface AuditEvent {
  /** Deterministic: sha256(subject|event|seq), so a repeated write is a no-op. */
  id: string;
  at: IsoInstant;
  actor: string;
  actorType: ActorType;
  invoiceId?: string;
  lineId?: string;
  event: string;
  detail: Record<string, unknown>;
}

export interface VendorRecord {
  id: string;
  name: string;
  demo: boolean;
}

/** A roster person as the evidence adapter matches them in Jira (accountId on real sites, alias on demo sites). */
export interface PersonRef {
  personKey: string;
  displayName: string;
  accountId?: string;
  alias?: string;
}

export interface SowRecord {
  sow: Sow;
  vendorId: string;
  name: string;
  activeFrom: IsoDate;
  activeTo?: IsoDate;
  people: PersonRef[];
  demo: boolean;
}

export type InvoiceSource = 'panel' | 'portal' | 'attachment' | 'demo' | 'own-data';

/** The `invoices` row: the header plus the bookkeeping the use cases need. */
export interface InvoiceRow {
  header: InvoiceHeader;
  state: InvoiceState;
  sowId: string;
  issueKey: string | null;
  source: InvoiceSource;
  csvSha256: string;
  matchSeq: number;
  linesTotal: number;
  linesDone: number;
  createdBy: string | null;
  matchedAt: IsoInstant | null;
  closedAt: IsoInstant | null;
  demo: boolean;
}

/** One release row; `guards` hold each released line's state before the release (finishing an interrupted one). */
export interface StoredRelease {
  release: Release;
  state: 'PENDING' | 'DONE';
  actor: string;
  guards: { lineId: string; fromState: LineRecord['state']; fromHeld: number }[];
}

export interface RepoPort {
  // Vendors and SOWs
  vendorForContact(accountId: string): Promise<VendorRecord | null>;
  getVendor(vendorId: string): Promise<VendorRecord | null>;
  /** The vendor's SOW active on `on` (the latest `active_from` wins), or null. */
  activeSow(vendorId: string, on: IsoDate): Promise<SowRecord | null>;
  getSow(sowId: string): Promise<SowRecord | null>;
  saveVendor(v: VendorRecord, at: IsoInstant): Promise<void>;
  addVendorContact(vendorId: string, accountId: string, demo: boolean): Promise<void>;
  saveSow(s: SowRecord): Promise<void>;

  // Invoices
  getInvoiceRow(invoiceId: string): Promise<InvoiceRow | null>;
  invoiceForIssue(issueKey: string): Promise<InvoiceRow | null>;
  /** Header, state and every line with verdicts, Fair-Pay items and contest. */
  getInvoice(invoiceId: string): Promise<InvoiceSnapshot | null>;
  listVendorInvoices(vendorId: string): Promise<InvoiceSnapshot[]>;
  /** Ids of the invoices with a line billing this Jira ticket (Rovo `billed-for`). */
  invoicesForTicket(ticketKey: string): Promise<string[]>;
  saveInvoiceRow(row: InvoiceRow): Promise<void>;
  /** Guarded state change: applies only while the stored state is `from`. */
  setInvoiceState(invoiceId: string, from: InvoiceState, to: InvoiceState, extra?: { matchSeq?: number; linesDone?: number; matchedAt?: IsoInstant | null }): Promise<boolean>;
  setLinesDone(invoiceId: string, linesDone: number): Promise<void>;
  saveSource(invoiceId: string, csv: string, skipped: SkippedRow[]): Promise<void>;
  getSource(invoiceId: string): Promise<{ csv: string; skipped: SkippedRow[] } | null>;
  /** Removes the invoice's lines, verdicts and Fair-Pay items, then inserts `lines` (re-ingest before anything moved). */
  replaceLines(invoiceId: string, lines: LineRecord[]): Promise<void>;
  /** Guarded update: applies only when the stored row still has `expected` state and held. */
  updateLine(invoiceId: string, next: LineRecord, expected: Pick<LineRecord, 'state' | 'heldCents'>): Promise<boolean>;
  saveVerdicts(invoiceId: string, lineId: string, verdicts: Verdict[], matchSeq: number): Promise<void>;
  saveFairPay(invoiceId: string, lineId: string, items: FairPayItem[]): Promise<void>;
  saveContest(c: { invoiceId: string; vendorId: string; lineId: string; state: 'OPEN' | 'UPHELD' | 'REJECTED'; openedAt: IsoInstant; note: string }): Promise<void>;

  // Money
  ledgerForVendor(vendorId: string): Promise<LedgerEntry[]>;
  insertLedger(vendorId: string, releaseId: string, entries: LedgerEntry[], paidAt: IsoInstant, demo: boolean): Promise<void>;
  insertRelease(r: StoredRelease): Promise<void>;
  markReleaseDone(releaseId: string): Promise<void>;
  pendingRelease(invoiceId: string): Promise<StoredRelease | null>;
  countReleases(invoiceId: string): Promise<number>;

  appendAudit(event: AuditEvent): Promise<void>;

  /** Deletes every row of one vendor: its invoices and their lines, verdicts, Fair-Pay, contests, releases,
   *  audit rows, the ledger, its SOWs and contacts. Used by "Set up demo" and "Reset demo data" only. */
  resetVendorData(vendorId: string): Promise<{ invoices: number }>;
}

/** Builds the Jira half of the rule inputs (src/jira/evidence.ts). */
export interface EvidencePort {
  collect(req: { header: InvoiceHeader; sow: Sow; people: PersonRef[]; ticketKeys: string[] }): Promise<{
    tickets: Record<string, TicketEvidence>;
    counts: Record<string, number | null>;
  }>;
  /** Jira-sourced counter-evidence for the flagged lines only (siblings in the same epic). */
  counterEvidence(req: { header: InvoiceHeader; people: PersonRef[]; lines: InvoiceLine[]; tickets: Record<string, TicketEvidence> }): Promise<CounterEvidenceInput>;
}

export interface Settings {
  demoMode: boolean;
  realSiteRules: boolean;
}

export interface SettingsPort {
  get(): Promise<Settings>;
}

export interface Ports {
  clock: ClockPort;
  queue: QueuePort;
  lock: LockPort;
  repo: RepoPort;
  evidence: EvidencePort;
  settings: SettingsPort;
}
