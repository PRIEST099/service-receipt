// graph:connector `sr-receipts`: the connection lifecycle and the receipt push (ARCHITECTURE.md section 6, "Graph").
// Everything here is best-effort: the core path (match, release, gates) never waits on, or fails because of, the
// graph. No connection (no org admin has clicked Connect yet) means nothing is pushed and the admin page says so.
import type { Ports } from '../ports';
import { receiptDocument, receiptExternalId, RECEIPT_OBJECT_TYPE } from './receiptDoc';

export const CONNECTION_KEY = 'graph:connectionId';
export const pushKey = (invoiceId: string): string => `graph:doc:${invoiceId}`;
export const viewersKey = (invoiceId: string): string => `graph:viewers:${invoiceId}`;
const ACCOUNT_RE = /^[A-Za-z0-9:_-]{6,128}$/;

export interface Kv {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
}

/** The slice of @forge/teamwork-graph the app uses (injected, so tests need no SDK). */
export interface GraphClient {
  setObjects(req: { objects: unknown[]; connectionId: string }): Promise<{ success: boolean; results?: { accepted?: unknown[]; rejected?: { error?: unknown; errors?: unknown }[] }; error?: string }>;
  getObjectIndexStatusByExternalId(req: { objectType: string; externalId: string; connectionId: string }): Promise<{ success: true; status: string; checkedAt?: string } | { success: false; error: string }>;
  deleteObjectsByExternalId?(req: { objectType: string; externalIds: string[]; connectionId: string }): Promise<{ success: boolean; error?: string }>;
}

export interface PushRecord {
  externalId: string;
  invoiceNumber: string;
  requestKey: string;
  pushedAt: string;
  usn: number;
  ok: boolean;
  message: string;
}

export interface ConnectionEvent {
  action?: string;
  connectionId?: string;
  name?: string;
  body?: { action?: string; connectionId?: string; name?: string };
}

/** onConnectionChange: CREATED and UPDATED store the connection id; DELETED forgets it (Atlassian deletes the data). */
export async function handleConnectionChange(kv: Kv, event: ConnectionEvent): Promise<'STORED' | 'REMOVED' | 'IGNORED'> {
  const e = event?.body ?? event ?? {};
  const action = String(e.action ?? '').toUpperCase();
  const id = typeof e.connectionId === 'string' ? e.connectionId : '';
  if ((action === 'CREATED' || action === 'UPDATED') && id) {
    await kv.set(CONNECTION_KEY, { connectionId: id, name: e.name ?? null, since: new Date().toISOString() });
    return 'STORED';
  }
  if (action === 'DELETED') {
    await kv.delete(CONNECTION_KEY);
    return 'REMOVED';
  }
  return 'IGNORED';
}

export async function connectionId(kv: Kv): Promise<string | null> {
  const c = await kv.get<{ connectionId?: string }>(CONNECTION_KEY);
  return typeof c?.connectionId === 'string' && c.connectionId ? c.connectionId : null;
}

export interface PushDeps {
  ports: Pick<Ports, 'repo' | 'clock'>;
  kv: Kv;
  graph: GraphClient;
  /** https://<site>.atlassian.net; throws when it cannot be read. */
  siteUrl: () => Promise<string>;
  /** The request's issue id and reporter, read as the app; null when it cannot be read. */
  requestInfo: (issueKey: string) => Promise<{ issueId: string; reporter: string | null } | null>;
  /** Whether the account can browse the issue right now (as the app); null when the check itself failed. */
  canBrowse: (accountId: string, issueId: string) => Promise<boolean | null>;
}

/** Pushes (or updates) one invoice's receipt Document. Never throws; returns what happened. */
export async function pushReceipt(d: PushDeps, invoiceId: string, actorAccountId?: string): Promise<PushRecord | { skipped: string }> {
  try {
    // Remember who acted on the invoice (they can see the request), so they can find the receipt in search.
    if (actorAccountId && ACCOUNT_RE.test(actorAccountId) && !actorAccountId.startsWith('simulated')) {
      const known = (await d.kv.get<string[]>(viewersKey(invoiceId))) ?? [];
      if (!known.includes(actorAccountId)) await d.kv.set(viewersKey(invoiceId), [...known, actorAccountId].slice(-49));
    }
    const conn = await connectionId(d.kv);
    if (!conn) return { skipped: 'not connected' };
    // The sequence number is taken before the data is read, so a push that read older data can never win
    // over one that read newer data; it also always grows past the previous push.
    const now = d.ports.clock.now();
    const usn = Math.max(Date.parse(now), ((await lastPush(d.kv, invoiceId))?.usn ?? 0) + 1);
    const row = await d.ports.repo.getInvoiceRow(invoiceId);
    const snap = await d.ports.repo.getInvoice(invoiceId);
    if (!row || !snap || !row.issueKey) return { skipped: 'no invoice on a Jira request' };
    const vendor = await d.ports.repo.getVendor(row.header.vendorId);
    const site = (await d.siteUrl()).replace(/\/+$/, '');
    if (!/^https:\/\/[^/\s]+$/.test(site)) return { skipped: 'site URL unavailable' };
    const info = await d.requestInfo(row.issueKey);
    if (!info) return { skipped: 'request unreadable' };
    // Viewers are re-checked on every push: anyone who can no longer browse the request is dropped for good.
    const remembered = (await d.kv.get<string[]>(viewersKey(invoiceId))) ?? [];
    const candidates = [...new Set([...(info.reporter ? [info.reporter] : []), ...remembered])].filter((a) => ACCOUNT_RE.test(a));
    const viewers: string[] = [];
    for (const a of candidates) {
      const ok = await d.canBrowse(a, info.issueId);
      if (ok === null) return { skipped: 'permission check unavailable' };
      if (ok) viewers.push(a);
    }
    if (viewers.length !== candidates.length) await d.kv.set(viewersKey(invoiceId), remembered.filter((a) => viewers.includes(a)));
    if (viewers.length === 0) return { skipped: 'nobody to share the receipt with yet' };
    const sow = await d.ports.repo.getSow(row.sowId);
    const doc = { ...receiptDocument({ snap, vendorName: vendor?.name ?? 'vendor', requestKey: row.issueKey, siteUrl: site, now, viewers, knownMilestones: (sow?.sow.milestones ?? []).map((m) => m.id) }), updateSequenceNumber: usn };
    const res = await d.graph.setObjects({ objects: [doc], connectionId: conn });
    const rejected = res.results?.rejected ?? [];
    const ok = res.success && rejected.length === 0;
    const record: PushRecord = {
      externalId: doc.id,
      invoiceNumber: row.header.invoiceNumber,
      requestKey: row.issueKey,
      pushedAt: now,
      usn: doc.updateSequenceNumber,
      ok,
      message: ok ? 'Accepted by the Teamwork Graph' : `Refused: ${JSON.stringify(rejected.length ? rejected : res.error ?? 'unknown').slice(0, 300)}`,
    };
    await d.kv.set(pushKey(invoiceId), record);
    if (!ok) console.warn(`graph push ${doc.id}: ${record.message}`);
    return record;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.warn(`graph push ${invoiceId} failed: ${message}`);
    return { skipped: `error: ${message.slice(0, 200)}` };
  }
}

export async function lastPush(kv: Kv, invoiceId: string): Promise<PushRecord | null> {
  return (await kv.get<PushRecord>(pushKey(invoiceId))) ?? null;
}

/** Index status of a pushed receipt (INDEXED, NOT_INDEXED, UNKNOWN), for the admin page. */
export async function indexStatus(kv: Kv, graph: GraphClient, invoiceId: string): Promise<string> {
  const conn = await connectionId(kv);
  if (!conn) return 'NOT_CONNECTED';
  try {
    const r = await graph.getObjectIndexStatusByExternalId({ objectType: RECEIPT_OBJECT_TYPE, externalId: receiptExternalId(invoiceId), connectionId: conn });
    return r.success ? r.status : `ERROR: ${r.error}`.slice(0, 120);
  } catch (e) {
    return `ERROR: ${e instanceof Error ? e.message : String(e)}`.slice(0, 120);
  }
}

/** A request was deleted in Jira: remove its receipt Document from the graph and forget the records. Never throws. */
export async function deleteReceiptForIssue(d: Pick<PushDeps, 'ports' | 'kv' | 'graph'>, issueKey: string): Promise<'DELETED' | 'NONE' | 'FAILED'> {
  try {
    const row = await d.ports.repo.invoiceForIssue(issueKey);
    if (!row) return 'NONE';
    const invoiceId = row.header.invoiceId;
    const conn = await connectionId(d.kv);
    if (conn && d.graph.deleteObjectsByExternalId) {
      const r = await d.graph.deleteObjectsByExternalId({ objectType: RECEIPT_OBJECT_TYPE, externalIds: [receiptExternalId(invoiceId)], connectionId: conn });
      if (!r.success) {
        console.warn(`graph delete ${invoiceId}: ${r.error ?? 'refused'}`);
        return 'FAILED';
      }
    }
    await d.kv.delete(pushKey(invoiceId));
    await d.kv.delete(viewersKey(invoiceId));
    return 'DELETED';
  } catch (e) {
    console.warn(`graph delete for ${issueKey} failed: ${e instanceof Error ? e.message : String(e)}`);
    return 'FAILED';
  }
}
