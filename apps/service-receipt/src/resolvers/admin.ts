// Admin page (jira:adminPage `sr-admin`), M3: "Set up demo" with live progress, and the demo control
// "Vendor submits the November invoice", which opens a real Jira Service Management request in the seeded
// invoice project (the caller is its reporter, so the panel and portal show it to them) and ingests the CSV.
// Every call is Jira-admin only, checked asUser; ids come from context, never from the payload.
import { randomUUID } from 'node:crypto';
import { route } from '@forge/api';
import type { JiraCall } from '../jira/client';
import { ok } from '../jira/client';
import type { Ports } from '../ports';
import type { Setup } from '../platform/settings';
import { demoInvoiceCsv, seedDemoAppData } from '../seed/appData';
import { newSeedState, SEED_STEPS, siteFixture, type SeedState } from '../seed/jiraSeed';
import { ingestInvoice } from '../usecases/ingestInvoice';
import { clearOwnDataCheck, ownDataSummary, startOwnDataCheck, type OwnDataMeta } from '../usecases/ownDataCheck';
import { connectionId, indexStatus, lastPush, pushReceipt, type GraphClient, type Kv, type PushDeps } from '../graph/connector';

export interface AdminContext {
  accountId?: string;
  accountType?: string;
}

export interface AdminDeps {
  ports: Ports;
  userJira: JiraCall;
  ensureSchema: () => Promise<boolean>;
  getSeed: () => Promise<SeedState | null>;
  saveSeed: (s: SeedState) => Promise<void>;
  getSetup: () => Promise<Setup>;
  saveSetup: (patch: Setup) => Promise<Setup>;
  /** Teamwork Graph connector; absent when the graph layer is off. */
  graph?: { kv: Kv; client: GraphClient; push: PushDeps };
  /** Own-data check (OWN-1): asApp Jira reads and the KVS record of the last check. */
  ownData?: { appJira: JiraCall; getMeta: () => Promise<OwnDataMeta | null>; saveMeta: (m: OwnDataMeta | null) => Promise<void> };
}

type Out = Record<string, unknown> & { status: string };

const STEP_LABEL: Record<(typeof SEED_STEPS)[number], string> = {
  'invoice-project': 'Create the "Vendor Invoices" service project',
  'checkout-project': 'Create the "Checkout" software project',
  issues: 'Create epics, tickets and critical bugs',
  worklogs: 'Log the vendor team\'s work (backdated into the period)',
  comments: 'Add the comments the evidence needs',
  workflow: 'Add the invoice statuses and Jira\'s refusal rule',
  'app-data': 'Load the vendor, contract and the earlier invoice',
};

function summary(s: SeedState | null) {
  if (!s) return null;
  return {
    runId: s.runId,
    anchor: s.anchor,
    startedAt: s.startedAt,
    finishedAt: s.finishedAt ?? null,
    done: SEED_STEPS.every((k) => s.steps[k] === 'done'),
    steps: SEED_STEPS.map((k) => ({ key: k, label: STEP_LABEL[k], state: s.steps[k] })),
    error: s.error ?? null,
    progress: { worklogs: s.cursor.worklog, comments: s.cursor.comment },
    invoiceProject: s.invoiceProject ? { key: s.invoiceProject.key, portalId: s.invoiceProject.portalId ?? null } : null,
    checkoutProject: s.checkoutProject ? { key: s.checkoutProject.key } : null,
    counts: s.counts ?? null,
    gate: s.gate ? { shortPay: s.gate.statuses.shortPay.name, closed: s.gate.statuses.closed.name } : null,
  };
}

export function createAdminHandlers(deps: AdminDeps) {
  const { ports, userJira } = deps;

  async function isAdmin(): Promise<boolean> {
    const r = await userJira('GET', route`/rest/api/3/mypermissions?permissions=ADMINISTER`);
    return ok(r) && (r.body as { permissions?: { ADMINISTER?: { havePermission?: unknown } } })?.permissions?.ADMINISTER?.havePermission === true;
  }

  async function guard(context: AdminContext | undefined, fn: (accountId: string) => Promise<Out>): Promise<Out> {
    try {
      const accountId = context?.accountId;
      if (!accountId || context?.accountType === 'anonymous') return { status: 'forbidden', message: 'Sign in to use Service Receipt.' };
      if (!(await isAdmin())) return { status: 'forbidden', message: 'Only Jira administrators can use this page.' };
      if (!(await deps.ensureSchema())) return { status: 'preparing', message: 'Storage is being prepared. This takes under a minute after install.' };
      return await fn(accountId);
    } catch (e) {
      const ref = randomUUID().slice(0, 8);
      console.error(`admin resolver error ${ref}`, e instanceof Error ? e.message : String(e));
      return { status: 'error', message: `Something went wrong (reference ${ref}). Try again.` };
    }
  }

  return {
    async getAdmin({ context }: { context?: AdminContext }) {
      return guard(context, async () => {
        const setup = await deps.getSetup();
        const { demoMode } = await ports.settings.get();
        return { status: 'ok', demoMode, seed: summary(await deps.getSeed()), demoRequestKey: setup.demoRequestKey ?? null };
      });
    },

    /** Starts "Set up demo", or resumes one that stopped. The worker records progress; the page polls getAdmin. */
    async startSeed({ context }: { context?: AdminContext }) {
      return guard(context, async (accountId) => {
        let s = await deps.getSeed();
        if (s && SEED_STEPS.every((k) => s!.steps[k] === 'done')) return { status: 'ok', seed: summary(s), alreadyDone: true };
        if (!s) {
          const now = ports.clock.now();
          s = newSeedState(randomUUID(), accountId, now.slice(0, 10), now);
          await deps.saveSeed(s);
        }
        await ports.queue.push('seed-q', { runId: s.runId });
        return { status: 'ok', seed: summary(s) };
      });
    },

    /** Own-data check: the last check's receipt summary (counts per state, flagged lines with reasons). */
    async ownDataStatus({ context }: { context?: AdminContext }) {
      return guard(context, async () => {
        const o = deps.ownData;
        if (!o) return { status: 'ok', enabled: false };
        return { status: 'ok', enabled: true, summary: await ownDataSummary(ports, await o.getMeta()) };
      });
    },

    /**
     * Own-data check: reads the chosen project's worklogs as the app, drafts an invoice from them under its own
     * vendor ("Your team (own-data check)", demo = 0) and queues the real match. Creates no Jira issue and never
     * touches the demo vendor. Only the project key, days and rate are read from the payload.
     */
    async startOwnData({ payload, context }: { payload?: unknown; context?: AdminContext }) {
      return guard(context, async (accountId) => {
        const o = deps.ownData;
        if (!o) return { status: 'invalid', message: 'The own-data check is not available.' };
        const p = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
        const r = await startOwnDataCheck(ports, { appJira: o.appJira, userJira, getMeta: o.getMeta, saveMeta: o.saveMeta }, { projectKey: p['projectKey'], days: p['days'], rate: p['rate'], actorAccountId: accountId });
        return r.status === 'ok' ? { status: 'ok', summary: await ownDataSummary(ports, r.meta) } : r;
      });
    },

    /** Own-data check: deletes its invoice, SOW and vendor rows. The demo vendor is untouched. */
    async clearOwnData({ context }: { context?: AdminContext }) {
      return guard(context, async () => {
        const o = deps.ownData;
        if (!o) return { status: 'invalid', message: 'The own-data check is not available.' };
        const r = await clearOwnDataCheck(ports, { saveMeta: o.saveMeta });
        return { status: 'ok', cleared: r.invoices };
      });
    },

    /** Teamwork Graph connector: connection, and the last push and index status of each demo invoice's receipt. */
    async graphStatus({ context }: { context?: AdminContext }) {
      return guard(context, async () => {
        const g = deps.graph;
        if (!g) return { status: 'ok', enabled: false };
        const conn = await connectionId(g.kv);
        const vendorId = (await deps.getSetup()).demoVendorId;
        const invoices = vendorId ? await ports.repo.listVendorInvoices(vendorId) : [];
        const receipts = [];
        for (const inv of invoices) {
          const push = await lastPush(g.kv, inv.header.invoiceId);
          const row = push ? null : await ports.repo.getInvoiceRow(inv.header.invoiceId);
          receipts.push({ invoiceNumber: inv.header.invoiceNumber, push, onRequest: push ? true : !!row?.issueKey, index: push && conn ? await indexStatus(g.kv, g.client, inv.header.invoiceId) : null });
        }
        return { status: 'ok', enabled: true, connected: !!conn, receipts };
      });
    },

    /** Pushes every demo invoice's receipt to the Teamwork Graph now (normally each change pushes on its own). */
    async pushReceipts({ context }: { context?: AdminContext }) {
      return guard(context, async () => {
        const g = deps.graph;
        if (!g) return { status: 'invalid', message: 'The Teamwork Graph is not enabled for this app.' };
        if (!(await connectionId(g.kv))) return { status: 'invalid', message: 'Not connected yet: an organization admin must connect the "Service Receipt receipts" connector in Atlassian Administration first.' };
        const vendorId = (await deps.getSetup()).demoVendorId;
        const invoices = vendorId ? await ports.repo.listVendorInvoices(vendorId) : [];
        const results = [];
        for (const inv of invoices) results.push({ invoiceNumber: inv.header.invoiceNumber, ...(await pushReceipt(g.push, inv.header.invoiceId)) });
        return { status: 'ok', results };
      });
    },

    /**
     * Demo control: replay the judge path from the start. Reopens the critical bugs the demo closed, resets the
     * demo vendor's app data (both invoices, contests, releases and audit) to the seeded state, and forgets the
     * demo request so "Vendor submits" opens a new one. Jira projects, issues and worklogs are kept.
     */
    async replayDemo({ context }: { context?: AdminContext }) {
      return guard(context, async (accountId) => {
        const s = await deps.getSeed();
        if (!s || !SEED_STEPS.every((k) => s.steps[k] === 'done') || !s.checkoutProject) return { status: 'invalid', message: 'Run "Set up demo" first.' };
        const reopened = await reopenSev1Bugs(userJira, s.checkoutProject.key);
        const fx = siteFixture(s)!;
        await ports.repo.resetVendorData(fx.vendorId);
        await seedDemoAppData(ports.repo, fx, [s.actor, accountId], ports.clock.now());
        await deps.saveSetup({ demoRequestKey: '' });
        return { status: 'ok', reopened };
      });
    },

    /**
     * Demo control: the vendor submits the November invoice. Creates a request in the seeded service project
     * with the caller as reporter, attaches the CSV as the invoice, and starts the match.
     */
    async vendorSubmits({ context }: { context?: AdminContext }) {
      return guard(context, async (accountId) => {
        const s = await deps.getSeed();
        if (!s || !SEED_STEPS.every((k) => s.steps[k] === 'done') || !s.invoiceProject) return { status: 'invalid', message: 'Run "Set up demo" first.' };
        const setup = await deps.getSetup();
        if (setup.demoRequestKey && (await ports.repo.invoiceForIssue(setup.demoRequestKey))) return { status: 'ok', issueKey: setup.demoRequestKey, existing: true };
        const fx = siteFixture(s)!;
        const r = await userJira('POST', route`/rest/servicedeskapi/request`, {
          serviceDeskId: s.invoiceProject.serviceDeskId,
          requestTypeId: s.invoiceProject.requestTypeId,
          requestFieldValues: {
            summary: `Invoice ${fx.november.header.invoiceNumber} from ${fx.vendorName}`,
            description: `Time-and-materials invoice for ${fx.november.header.periodStart} to ${fx.november.header.periodEnd}, 34 lines. Submitted through the demo controls on behalf of the vendor.`,
          },
        });
        const issueKey = (r.body as { issueKey?: unknown } | null)?.issueKey;
        if (!ok(r) || typeof issueKey !== 'string') return { status: 'error', message: `Jira did not create the request (HTTP ${r.status}).` };
        await deps.saveSetup({ demoRequestKey: issueKey });
        const result = await ingestInvoice(ports, { issueKey, reporterAccountId: accountId, csv: demoInvoiceCsv(fx), source: 'demo', actor: { accountId: `simulated:${fx.vendorId}`, type: 'simulated' } });
        return { status: 'ok', issueKey, result };
      });
    },
  };
}

/** Moves every closed `sev-1` bug of the demo checkout project back to a not-done status. Returns the keys. */
export async function reopenSev1Bugs(jira: JiraCall, projectKey: string): Promise<string[]> {
  const found = await jira('POST', route`/rest/api/3/search/jql`, { jql: `project = ${projectKey} AND labels = "sev-1" AND statusCategory = Done ORDER BY key ASC`, maxResults: 50, fields: ['summary'] });
  const keys = ((found.body as { issues?: { key?: string }[] } | null)?.issues ?? []).map((i) => i.key).filter((k): k is string => !!k);
  const reopened: string[] = [];
  for (const key of keys) {
    const tr = await jira('GET', route`/rest/api/3/issue/${key}/transitions`);
    const list = (tr.body as { transitions?: { id: string; to?: { statusCategory?: { key?: string } } }[] } | null)?.transitions ?? [];
    const back = list.find((t) => t.to?.statusCategory?.key === 'new') ?? list.find((t) => t.to?.statusCategory?.key === 'indeterminate');
    if (!back) continue;
    const r = await jira('POST', route`/rest/api/3/issue/${key}/transitions`, { transition: { id: back.id } });
    if (ok(r)) reopened.push(key);
  }
  return reopened;
}
