// Issue panel resolver (jira:issuePanel sr-panel). Trusts `context` only (ARCHITECTURE.md section
// 5, "Resolver authorisation"): the issue comes from context.extension.issue, the caller from
// context.accountId, and every call first confirms with one asUser read that the caller can see
// the issue (that read also returns the reporter, whose vendor contact attributes the invoice).
// Every read path calls ensureSchema first and answers "preparing" instead of failing.
import { MAX_BYTES, MAX_LINES, parseInvoiceCsv } from '../core/csv';
import { demoFixture } from '../core/fixtures/demo';
import { route } from '@forge/api';
import { sumCents } from '../core/money';
import { formatCents } from '../core/money';
import { ingestInvoice, utf8Bytes } from '../usecases/ingestInvoice';
import { panelView } from '../usecases/panelView';
import { demoInvoiceCsv, seedDemoAppData } from '../seed/appData';
import type { JiraCall } from '../jira/client';
import type { Ports } from '../ports';
import type { Setup } from '../platform/settings';
import { ok as jiraOk } from '../jira/client';
import type { SeedState } from '../seed/jiraSeed';
import { releaseUndisputed } from '../usecases/release';
import { applyGate, applyLineAction, recheck } from '../usecases/lineActions';
import { graphFairPay, type TwgCall } from '../graph/fairPayGraph';
import { evidenceCutoffMs } from '../core/rules/evidenceCutoff';

export interface PanelContext {
  accountId?: string;
  accountType?: string;
  /** The site's cloud id (Forge resolver context), used to build Teamwork Graph ARIs. */
  cloudId?: string;
  extension?: { issue?: { key?: string; id?: string | number } };
}

export interface PanelDeps {
  ports: Ports;
  /** Jira as the resolver's caller. */
  userJira: JiraCall;
  ensureSchema: () => Promise<boolean>;
  getSetup: () => Promise<Setup>;
  saveSetup: (patch: Setup) => Promise<Setup>;
  /** Jira as the app user (demo controls only). */
  appJira: JiraCall;
  /** The "Set up demo" record: gate statuses and transitions, seeded projects. */
  getSeed: () => Promise<SeedState | null>;
  /** Teamwork Graph read API as the caller; absent when the graph layer is off. */
  twg?: TwgCall;
}

export type Refused = { status: 'preparing' } | { status: 'forbidden'; message: string } | { status: 'error'; message: string };

type Access = { ok: true; issueKey: string; accountId: string; reporter: string | null } | { ok: false; refused: Refused };

const KEY_RE = /^[A-Z][A-Z0-9_]+-[1-9][0-9]*$/;

/** Today's UTC day: the demo anchor is the last day of the rolling 30-day period. */
const utcDay = (iso: string): string => iso.slice(0, 10);

export function createPanelHandlers(deps: PanelDeps) {
  const { ports, userJira } = deps;

  /** True while a milestone line still waits on its Jira count (an open line with ACCEPTANCE_NOT_MET). */
  async function milestonePending(invoiceId: string): Promise<boolean> {
    const snap = await ports.repo.getInvoice(invoiceId);
    return (snap?.lines ?? []).some(
      (l) => l.kind === 'MILESTONE' && (l.state === 'FLAGGED' || l.state === 'CONTESTED' || l.state === 'REJECTED') && l.verdicts.some((v) => v.rule === 'ACCEPTANCE_NOT_MET' && v.status !== 'SUPPORTED'),
    );
  }

  async function access(context: PanelContext | undefined): Promise<Access> {
    const accountId = context?.accountId;
    const issueKey = String(context?.extension?.issue?.key ?? '').toUpperCase();
    if (!accountId || context?.accountType === 'anonymous') return { ok: false, refused: { status: 'forbidden', message: 'Sign in to see this panel.' } };
    if (!KEY_RE.test(issueKey)) return { ok: false, refused: { status: 'forbidden', message: 'This panel works on a Jira work item only.' } };
    const r = await userJira('GET', route`/rest/api/3/issue/${issueKey}?fields=reporter`);
    if (r.status !== 200) return { ok: false, refused: { status: 'forbidden', message: 'You do not have access to this work item.' } };
    const reporter = (r.body as { fields?: { reporter?: { accountId?: unknown } } })?.fields?.reporter?.accountId;
    return { ok: true, issueKey, accountId, reporter: typeof reporter === 'string' ? reporter : null };
  }

  async function isSiteAdmin(): Promise<boolean> {
    const r = await userJira('GET', route`/rest/api/3/mypermissions?permissions=ADMINISTER`);
    return r.status === 200 && (r.body as { permissions?: { ADMINISTER?: { havePermission?: unknown } } })?.permissions?.ADMINISTER?.havePermission === true;
  }

  async function guard<T>(context: PanelContext | undefined, fn: (a: Extract<Access, { ok: true }>) => Promise<T>): Promise<T | Refused> {
    try {
      if (!(await deps.ensureSchema())) return { status: 'preparing' };
      const a = await access(context);
      if (!a.ok) return a.refused;
      return await fn(a);
    } catch (e) {
      const ref = Math.random().toString(36).slice(2, 8);
      console.error(`panel resolver error ${ref}`, e instanceof Error ? e.message : String(e));
      return { status: 'error', message: `Something went wrong (reference ${ref}). Try again.` };
    }
  }

  function csvOf(payload: unknown): string | null {
    const csv = (payload as { csv?: unknown } | undefined)?.csv;
    return typeof csv === 'string' && utf8Bytes(csv) <= MAX_BYTES ? csv : null;
  }

  const str = (p: unknown, k: string): string | undefined => {
    const v = (p as Record<string, unknown> | undefined)?.[k];
    return typeof v === 'string' && v.length <= 80 ? v : undefined;
  };
  const LINE_ACTIONS = new Set(['CONCEDE', 'DISMISS_FAIR_PAY', 'UPHOLD', 'REJECT']);

  async function invoiceOf(issueKey: string) {
    const row = await ports.repo.invoiceForIssue(issueKey);
    return row ? row.header : null;
  }

  return {
    /** Release every undisputed amount (judge path steps 4 and 7e). */
    async release({ context }: { context?: PanelContext }) {
      return guard(context, async (a) => {
        const h = await invoiceOf(a.issueKey);
        if (!h) return { status: 'invalid' as const, message: 'No invoice on this work item.' };
        return { status: 'ok' as const, result: await releaseUndisputed(ports, h.invoiceId, { accountId: a.accountId, type: 'user' }) };
      });
    },

    /** Concede a line, dismiss one Fair-Pay item, or uphold / reject a contest on this invoice. */
    async lineAction({ payload, context }: { payload?: unknown; context?: PanelContext }) {
      return guard(context, async (a) => {
        const h = await invoiceOf(a.issueKey);
        const lineId = str(payload, 'lineId');
        const action = str(payload, 'action');
        if (!h || !lineId || !action || !LINE_ACTIONS.has(action)) return { status: 'invalid' as const, message: 'That action is not available.' };
        const itemId = str(payload, 'itemId');
        const event = action === 'DISMISS_FAIR_PAY' ? (itemId ? { type: 'DISMISS_FAIR_PAY' as const, itemId } : null) : ({ type: action } as { type: 'CONCEDE' | 'UPHOLD' | 'REJECT' });
        if (!event) return { status: 'invalid' as const, message: 'Which Fair-Pay item?' };
        return { status: 'ok' as const, result: await applyLineAction(ports, h.invoiceId, lineId, event, { accountId: a.accountId, type: 'user' }) };
      });
    },

    /** Answer the vendor's contest on an earlier invoice of the same vendor (clears BUYER_ARREARS). */
    async answerBlocker({ payload, context }: { payload?: unknown; context?: PanelContext }) {
      return guard(context, async (a) => {
        const h = await invoiceOf(a.issueKey);
        const invoiceId = str(payload, 'invoiceId');
        const lineId = str(payload, 'lineId');
        const answer = str(payload, 'answer');
        if (!h || !invoiceId || !lineId || (answer !== 'UPHOLD' && answer !== 'REJECT')) return { status: 'invalid' as const, message: 'That answer is not available.' };
        const other = await ports.repo.getInvoiceRow(invoiceId);
        if (!other || other.header.vendorId !== h.vendorId) return { status: 'forbidden' as const, message: 'That invoice belongs to another vendor.' };
        return { status: 'ok' as const, result: await applyLineAction(ports, invoiceId, lineId, { type: answer }, { accountId: a.accountId, type: 'user' }) };
      });
    },

    /**
     * "Approve short-pay" and "Close invoice". On the seeded invoice project this moves the request through
     * Jira's own transition, so Jira's validator decides and its refusal is shown word for word; elsewhere
     * (no gate statuses on this project) the panel applies the same gate itself and says so.
     */
    async moveTo({ payload, context }: { payload?: unknown; context?: PanelContext }) {
      return guard(context, async (a) => {
        const h = await invoiceOf(a.issueKey);
        const role = str(payload, 'role');
        if (!h || (role !== 'shortPay' && role !== 'closed')) return { status: 'invalid' as const, message: 'That step is not available.' };
        const gate = role === 'shortPay' ? 'SHORT_PAY' : 'CLOSE';
        const actor = { accountId: a.accountId, type: 'user' as const };
        const seed = await deps.getSeed();
        const projectKey = a.issueKey.slice(0, a.issueKey.lastIndexOf('-'));
        const transitionId = seed?.gate && seed.invoiceProject?.key === projectKey ? seed.gate.statuses[role].transitionId : '';
        if (!transitionId) {
          const result = await applyGate(ports, h.invoiceId, gate, actor);
          return { status: 'ok' as const, via: 'panel' as const, result };
        }
        const r = await userJira('POST', route`/rest/api/3/issue/${a.issueKey}/transitions`, { transition: { id: transitionId } });
        if (r.status === 400) {
          const msgs = (r.body as { errorMessages?: unknown[]; errors?: Record<string, unknown> } | null) ?? {};
          const text = [...(Array.isArray(msgs.errorMessages) ? msgs.errorMessages : []), ...Object.values(msgs.errors ?? {})].map(String).join(' ');
          return { status: 'ok' as const, via: 'jira' as const, result: { ok: false as const, code: 'JIRA_REFUSED', message: text || 'Jira refused the transition.' } };
        }
        if (!jiraOk(r)) return { status: 'error' as const, message: `Jira answered HTTP ${r.status} to the transition.` };
        // Jira allowed it (our validator agreed); apply it now. The issue-updated trigger repeats it harmlessly.
        return { status: 'ok' as const, via: 'jira' as const, result: await applyGate(ports, h.invoiceId, gate, actor) };
      });
    },

    /**
     * Re-read Jira for open exceptions (a milestone becomes payable once its count passes). `milestonePending`
     * tells the panel a milestone line is still unmet, so a "no change" may only mean Jira's search index has not
     * caught up yet; the panel then calls this again every few seconds for a while (each call stays short).
     */
    async recheck({ context }: { context?: PanelContext }) {
      return guard(context, async (a) => {
        const h = await invoiceOf(a.issueKey);
        if (!h) return { status: 'invalid' as const, message: 'No invoice on this work item.' };
        const result = await recheck(ports, h.invoiceId, { accountId: a.accountId, type: 'user' });
        return { status: 'ok' as const, result, milestonePending: await milestonePending(h.invoiceId) };
      });
    },

    /** Demo control: close three of the open critical bugs in the seeded Checkout project, then re-check. */
    async demoCloseBugs({ context }: { context?: PanelContext }) {
      return guard(context, async (a) => {
        const { demoMode } = await ports.settings.get();
        const seed = await deps.getSeed();
        const h = await invoiceOf(a.issueKey);
        if (!demoMode || !seed?.checkoutProject || !h) return { status: 'invalid' as const, message: 'Demo controls need "Set up demo" first.' };
        const jql = `project = ${seed.checkoutProject.key} AND labels = "sev-1" AND statusCategory != Done ORDER BY key ASC`;
        const found = await deps.appJira('POST', route`/rest/api/3/search/jql`, { jql, maxResults: 3, fields: ['summary'] });
        const keys = ((found.body as { issues?: { key?: string }[] } | null)?.issues ?? []).map((i) => i.key).filter((k): k is string => !!k);
        const closed: string[] = [];
        for (const key of keys) {
          const tr = await deps.appJira('GET', route`/rest/api/3/issue/${key}/transitions`);
          const done = ((tr.body as { transitions?: { id: string; to?: { statusCategory?: { key?: string } } }[] } | null)?.transitions ?? []).find((t) => t.to?.statusCategory?.key === 'done');
          if (!done) continue;
          const r = await deps.appJira('POST', route`/rest/api/3/issue/${key}/transitions`, { transition: { id: done.id } });
          if (jiraOk(r)) closed.push(key);
        }
        // Jira's search index lags the transitions by a few seconds: wait until the count reflects them,
        // otherwise the recheck would still count the bugs as open (seen live on Dec 3).
        const openJql = `project = ${seed.checkoutProject.key} AND labels = "sev-1" AND statusCategory != Done`;
        for (let i = 0; i < 10 && closed.length; i++) {
          const c = await deps.appJira('POST', route`/rest/api/3/search/jql`, { jql: openJql, maxResults: 100, fields: ['summary'] });
          const open = keys.filter((k) => ((c.body as { issues?: { key?: string }[] } | null)?.issues ?? []).some((x) => x.key === k));
          if (closed.every((k) => !open.includes(k))) break;
          await new Promise((r) => setTimeout(r, 1500));
        }
        const result = await recheck(ports, h.invoiceId, { accountId: a.accountId, type: 'user' });
        return { status: 'ok' as const, closed, result, milestonePending: await milestonePending(h.invoiceId) };
      });
    },

    /** Demo control: the (simulated) vendor contests one flagged line of this invoice. */
    async demoVendorContest({ payload, context }: { payload?: unknown; context?: PanelContext }) {
      return guard(context, async (a) => {
        const { demoMode } = await ports.settings.get();
        const h = await invoiceOf(a.issueKey);
        const lineId = str(payload, 'lineId');
        if (!demoMode || !h || !lineId) return { status: 'invalid' as const, message: 'Demo controls are off.' };
        const note = 'Vendor (simulated): the loyalty widget was requested by your product owner in writing; see the attached email.';
        return { status: 'ok' as const, result: await applyLineAction(ports, h.invoiceId, lineId, { type: 'CONTEST' }, { accountId: `simulated:${h.vendorId}`, type: 'simulated' }, note) };
      });
    },

    /**
     * Fair-Pay from the Teamwork Graph for one line: the billed person's comments and pull requests on the ticket,
     * its parent and its related tickets. Runs only when someone asks (the read API is rate limited) and never
     * changes the receipt: what it finds is shown next to the Jira-based Fair-Pay items for the buyer to weigh.
     */
    async graphEvidence({ payload, context }: { payload?: unknown; context?: PanelContext }) {
      return guard(context, async (a) => {
        if (!deps.twg) return { status: 'ok' as const, graph: { status: 'UNAVAILABLE', message: 'The Teamwork Graph is not enabled for this app.', items: [], relatedChecked: 0 } };
        const cloudId = String(context?.cloudId ?? '');
        const row = await ports.repo.invoiceForIssue(a.issueKey);
        const lineId = str(payload, 'lineId');
        const snap = row ? await ports.repo.getInvoice(row.header.invoiceId) : null;
        const line = snap && lineId ? snap.lines.find((l) => l.id === lineId) : undefined;
        if (!row || !line) return { status: 'invalid' as const, message: 'That line is not on this invoice.' };
        if (!line.ticketKey || !line.personKey) return { status: 'ok' as const, graph: { status: 'NONE', message: 'This line has no ticket or person to look up.', items: [], relatedChecked: 0 } };
        if (!/^[0-9a-f-]{36}$/i.test(cloudId)) return { status: 'ok' as const, graph: { status: 'UNAVAILABLE', message: 'Teamwork Graph unavailable (no site context). The Jira checks above still apply.', items: [], relatedChecked: 0 } };
        const ticket = await userJira('GET', route`/rest/api/3/issue/${line.ticketKey}?fields=summary`);
        const issueId = (ticket.body as { id?: unknown } | null)?.id;
        if (ticket.status !== 200 || typeof issueId !== 'string') return { status: 'forbidden' as const, message: `You cannot see ${line.ticketKey}.` };
        const sow = await ports.repo.getSow(row.sowId);
        const person = sow?.people.find((p) => p.personKey === line.personKey);
        const who = { displayName: person?.displayName ?? line.personKey, ...(person?.alias ? { alias: person.alias } : {}), ...(person?.accountId ? { accountId: person.accountId } : {}) };
        const cutoffMs = evidenceCutoffMs(snap!.header, sow?.sow.graceDays ?? 0);
        return { status: 'ok' as const, graph: await graphFairPay(deps.twg, cloudId, { issueId, key: line.ticketKey }, who, { cutoffMs }) };
      });
    },

    /** Everything the panel shows. */
    async getPanel({ context }: { context?: PanelContext }) {
      return guard(context, async (a) => {
        const invoice = await panelView(ports, a.issueKey);
        const setup = await deps.getSetup();
        const vendor = a.reporter ? await ports.repo.vendorForContact(a.reporter) : null;
        const { demoMode } = await ports.settings.get();
        return {
          status: 'ok' as const,
          issueKey: a.issueKey,
          invoice,
          reporterVendor: vendor ? { id: vendor.id, name: vendor.name } : null,
          demo: { mode: demoMode, loaded: !!setup.demoAnchor, anchor: setup.demoAnchor ?? null, canLoad: !invoice && demoMode ? await isSiteAdmin() : false },
        };
      });
    },

    /** Parses without storing: line count, total, skipped rows and warnings. */
    async previewCsv({ payload, context }: { payload?: unknown; context?: PanelContext }) {
      return guard(context, async (a) => {
        const csv = csvOf(payload);
        if (csv === null) return { status: 'invalid' as const, message: `Paste at most ${MAX_BYTES / 1024} KB of CSV text.` };
        const vendor = a.reporter ? await ports.repo.vendorForContact(a.reporter) : null;
        if (!vendor) return { status: 'invalid' as const, message: 'The reporter of this work item is not a contact of any vendor.' };
        const parsed = parseInvoiceCsv(csv, { maxLines: MAX_LINES, maxBytes: MAX_BYTES, vendorId: vendor.id, submittedAt: ports.clock.now() });
        const total = sumCents(parsed.lines.map((l) => l.invoicedCents));
        return {
          status: 'ok' as const,
          vendorName: vendor.name,
          header: parsed.header,
          lineCount: parsed.lines.length,
          invoiced: { cents: total, text: formatCents(total) },
          skipped: parsed.skipped,
          warnings: parsed.warnings,
        };
      });
    },

    /** Stores the invoice on this work item and queues the match. */
    async submitCsv({ payload, context }: { payload?: unknown; context?: PanelContext }) {
      return guard(context, async (a) => {
        const csv = csvOf(payload);
        if (csv === null) return { status: 'invalid' as const, message: `Paste at most ${MAX_BYTES / 1024} KB of CSV text.` };
        const result = await ingestInvoice(ports, {
          issueKey: a.issueKey,
          reporterAccountId: a.reporter,
          csv,
          source: 'panel',
          actor: { accountId: a.accountId, type: 'user' },
        });
        return { status: 'ok' as const, result };
      });
    },

    /** Re-queues a failed (or never started) match. */
    async retryMatch({ context }: { context?: PanelContext }) {
      return guard(context, async (a) => {
        const row = await ports.repo.invoiceForIssue(a.issueKey);
        if (!row || (row.state !== 'MATCH_FAILED' && row.state !== 'RECEIVED')) return { status: 'ok' as const, queued: false };
        await ports.queue.push('match-q', { invoiceId: row.header.invoiceId });
        return { status: 'ok' as const, queued: true };
      });
    },

    /** Site admins, demo mode: loads the demo vendor and SOW and makes this work item's reporter a vendor contact. */
    async loadDemo({ context }: { context?: PanelContext }) {
      return guard(context, async (a) => {
        const { demoMode } = await ports.settings.get();
        if (!demoMode) return { status: 'invalid' as const, message: 'Demo mode is off.' };
        if (!(await isSiteAdmin())) return { status: 'forbidden' as const, message: 'Only a site admin can load the demo data.' };
        const setup = await deps.getSetup();
        const anchor = setup.demoAnchor ?? utcDay(ports.clock.now());
        const fx = demoFixture(anchor);
        const res = await seedDemoAppData(ports.repo, fx, [a.accountId, a.reporter ?? ''], ports.clock.now());
        await deps.saveSetup({ demoAnchor: anchor, demoVendorId: res.vendorId });
        return { status: 'ok' as const, anchor, ...res };
      });
    },

    /** The demo November invoice as CSV text, for the paste box. */
    async demoCsv({ context }: { context?: PanelContext }) {
      return guard(context, async () => {
        const setup = await deps.getSetup();
        if (!setup.demoAnchor) return { status: 'invalid' as const, message: 'Load the demo data first.' };
        return { status: 'ok' as const, csv: demoInvoiceCsv(demoFixture(setup.demoAnchor)) };
      });
    },
  };
}

export type PanelHandlers = ReturnType<typeof createPanelHandlers>;
