// "Set up demo" (ARCHITECTURE.md section 7): resumable, idempotent steps that create the Jira half of the
// demo and then the app data, recording progress in KVS `setup` so a retry never creates anything twice.
//
//   1 invoice-project   JSM project "Vendor Invoices" (company-managed service template, first the site offers), its service desk,
//                       request type and request issue type
//   2 checkout-project  company-managed software project "Checkout"
//   3 issues            3 epics, 33 November and 11 October tickets, 8 open critical bugs (label sev-1);
//                       a ticket's holder is marked with the person's alias label (no users are created)
//   4 worklogs          every fixture worklog, `started` backdated into its period, comment naming the alias
//   5 comments          every fixture comment footprint (line 9's person on a sibling: Fair-Pay evidence)
//   6 workflow          statuses In review / Short-pay approved / Invoice closed + the sr-gate validator
//   7 app-data          vendor, SOW, October invoice with its ledger and one open contest (demo = 1)
//
// Honest by construction: worklog `created` is the real time Jira records; only `started` is backdated.
import { route } from '@forge/api';
import { demoFixture, demoLogicalKeys, SEV1_LABEL, type DemoFixture } from '../core/fixtures/demo';
import type { IsoInstant } from '../core/types';
import type { RepoPort } from '../ports';
import { ensureGateWorkflow, type GateSetup } from '../jira/workflow';
import { ok, type JiraCall } from '../jira/client';
import { seedDemoAppData } from './appData';

export const SEED_STEPS = ['invoice-project', 'checkout-project', 'issues', 'worklogs', 'comments', 'workflow', 'app-data'] as const;
export type SeedStep = (typeof SEED_STEPS)[number];
export type StepState = 'pending' | 'running' | 'done' | 'failed';

export interface ProjectRef {
  id: string;
  key: string;
}

export interface SeedState {
  runId: string;
  actor: string;
  anchor: string;
  steps: Record<SeedStep, StepState>;
  error?: { step: SeedStep; message: string };
  startedAt: IsoInstant;
  finishedAt?: IsoInstant;
  /** Resume points inside long steps. */
  cursor: { worklog: number; comment: number };
  invoiceProject?: ProjectRef & { serviceDeskId: string; requestTypeId: string; issueTypeId: string; portalId?: string };
  checkoutProject?: ProjectRef & { types: Record<'Epic' | 'Task' | 'Bug', string> };
  /** logical key -> real key, filled while issues are created. */
  keys: Record<string, string>;
  gate?: GateSetup;
  counts?: { issues: number; worklogs: number; comments: number };
}

export interface SeedDeps {
  call: JiraCall;
  repo: RepoPort;
  now: () => IsoInstant;
  load(): Promise<SeedState | null>;
  save(s: SeedState): Promise<void>;
  /** Called once the app data is seeded, so the panel's demo controls know the anchor and vendor. */
  onAppData(anchor: string, vendorId: string): Promise<void>;
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const adf = (text: string) => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });

export function newSeedState(runId: string, actor: string, anchor: string, now: IsoInstant): SeedState {
  return {
    runId,
    actor,
    anchor,
    steps: Object.fromEntries(SEED_STEPS.map((s) => [s, 'pending'])) as Record<SeedStep, StepState>,
    startedAt: now,
    cursor: { worklog: 0, comment: 0 },
    keys: {},
  };
}

/** "2026-11-10T09:00:00.000Z" -> "2026-11-10T09:00:00.000+0000" (Jira's worklog format). */
export function jiraStarted(iso: string): string {
  return iso.replace(/Z$/, '+0000');
}

/** Service-project templates, newest-site fallbacks after the classic one (newer sites drop some; Dec 8 fresh-site run). */
export const SERVICE_TEMPLATES = [
  'com.atlassian.servicedesk:simplified-it-service-management',
  'com.atlassian.servicedesk:simplified-it-service-management-operations',
  'com.atlassian.servicedesk:simplified-internal-service-desk',
  'com.atlassian.servicedesk:simplified-external-service-desk',
  'com.atlassian.servicedesk:simplified-legal-service-desk',
] as const;
export const SOFTWARE_TEMPLATES = ['com.pyxis.greenhopper.jira:gh-simplified-kanban-classic', 'com.pyxis.greenhopper.jira:gh-simplified-scrum-classic'] as const;

/** Jira's answer when a site does not offer a project template. */
export function isMissingTemplate(body: unknown): boolean {
  return /template specified does not exist/i.test(JSON.stringify(body ?? ''));
}

/**
 * Create a project, trying each key until one is free. A template the site does not offer is dropped and the same
 * key retried with the next one; any other 400 (key taken) moves on to the next key.
 */
async function createProject(call: JiraCall, body: Json, templates: readonly string[], keys: string[], baseName: string): Promise<ProjectRef> {
  let last = '';
  let left = [...templates];
  keys: for (const [i, key] of keys.entries()) {
    const name = i === 0 ? baseName : `${baseName} ${i + 1}`;
    while (left.length > 0) {
      const r = await call('POST', route`/rest/api/3/project`, { ...body, projectTemplateKey: left[0], key, name });
      if (ok(r)) return { id: String(obj(r.body)['id']), key: String(obj(r.body)['key']) };
      last = JSON.stringify(r.body).slice(0, 300);
      if (r.status !== 400) break keys;
      if (isMissingTemplate(r.body)) {
        left = left.slice(1);
        continue;
      }
      continue keys;
    }
    const product = body['projectTypeKey'] === 'service_desk' ? 'Jira Service Management' : 'Jira Software';
    throw new Error(`could not create project ${baseName}: this site offers none of the project templates it needs. Is ${product} installed? Tried ${templates.map((t) => t.split(':')[1]).join(', ')}.`);
  }
  throw new Error(`could not create project ${baseName}: ${last}`);
}

/** A key already used by a project the seed created earlier is adopted, not re-created. */
async function existingProject(call: JiraCall, key: string | undefined): Promise<ProjectRef | null> {
  if (!key) return null;
  const r = await call('GET', route`/rest/api/3/project/${key}`);
  return ok(r) ? { id: String(obj(r.body)['id']), key: String(obj(r.body)['key']) } : null;
}

function aliasOf(fx: DemoFixture, personKey: string): string {
  return fx.cast.find((p) => p.personKey === personKey)?.alias ?? personKey;
}

async function stepInvoiceProject(d: SeedDeps, s: SeedState): Promise<void> {
  const p =
    (await existingProject(d.call, s.invoiceProject?.key)) ??
    (await createProject(
      d.call,
      { projectTypeKey: 'service_desk', leadAccountId: s.actor, assigneeType: 'UNASSIGNED' },
      SERVICE_TEMPLATES,
      ['SRVI', 'SRVI2', 'SRVI3', 'SRVI4', 'SRVI5'],
      'Vendor Invoices (demo)',
    ));
  const sds = await d.call('GET', route`/rest/servicedeskapi/servicedesk?limit=100`);
  const sd = arr(obj(sds.body)['values']).map(obj).find((x) => x['projectKey'] === p.key);
  if (!sd) throw new Error(`no service desk for project ${p.key}`);
  const serviceDeskId = String(sd['id']);
  const rts = await d.call('GET', route`/rest/servicedeskapi/servicedesk/${serviceDeskId}/requesttype?limit=100`);
  const types = arr(obj(rts.body)['values']).map(obj);
  const pick = types.find((t) => /general|request|help/i.test(String(t['name']))) ?? types[0];
  if (!pick) throw new Error(`no request type in service desk ${serviceDeskId}`);
  s.invoiceProject = { ...p, serviceDeskId, requestTypeId: String(pick['id']), issueTypeId: String(pick['issueTypeId'] ?? ''), portalId: String(sd['id']) };
}

async function stepCheckoutProject(d: SeedDeps, s: SeedState): Promise<void> {
  const p =
    (await existingProject(d.call, s.checkoutProject?.key)) ??
    (await createProject(
      d.call,
      { projectTypeKey: 'software', leadAccountId: s.actor, assigneeType: 'UNASSIGNED' },
      SOFTWARE_TEMPLATES,
      ['CHK', 'CHKD', 'SRCK', 'SRCK2', 'SRCK3'],
      'Checkout (demo)',
    ));
  const r = await d.call('GET', route`/rest/api/3/project/${p.key}`);
  const types = arr(obj(r.body)['issueTypes']).map(obj);
  const id = (name: string) => String(types.find((t) => String(t['name']).toLowerCase() === name.toLowerCase())?.['id'] ?? '');
  const t = { Epic: id('Epic'), Task: id('Task'), Bug: id('Bug') };
  if (!t.Epic || !t.Task || !t.Bug) throw new Error(`project ${p.key} lacks Epic, Task or Bug`);
  s.checkoutProject = { ...p, types: t };
}

/** Bulk-create in chunks of 50, recording each logical key's real key as soon as it exists. */
async function createIssues(d: SeedDeps, s: SeedState, items: { logical: string; fields: Json }[]): Promise<void> {
  const todo = items.filter((i) => !s.keys[i.logical]);
  for (let i = 0; i < todo.length; i += 50) {
    const chunk = todo.slice(i, i + 50);
    const r = await d.call('POST', route`/rest/api/3/issue/bulk`, { issueUpdates: chunk.map((c) => ({ fields: c.fields })) });
    const created = arr(obj(r.body)['issues']).map(obj);
    const errors = arr(obj(r.body)['errors']);
    if (!ok(r) && created.length === 0) throw new Error(`issue bulk create: HTTP ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
    chunk.forEach((c, j) => {
      const k = created[j]?.['key'];
      if (typeof k === 'string') s.keys[c.logical] = k;
    });
    await d.save(s);
    if (errors.length) throw new Error(`issue bulk create: ${JSON.stringify(errors).slice(0, 300)}`);
  }
}

async function stepIssues(d: SeedDeps, s: SeedState, fx: DemoFixture): Promise<void> {
  const cp = s.checkoutProject!;
  const logical = demoLogicalKeys();
  const project = { key: cp.key };
  const epicName = new Map(fx.epics.map((e) => [e.key, e.name]));
  await createIssues(d, s, logical.epics.map((k) => ({ logical: k, fields: { project, issuetype: { id: cp.types.Epic }, summary: epicName.get(k) ?? k } })));

  const summary = new Map<string, string>();
  for (const l of fx.november.lines) if (l.ticketKey) summary.set(l.ticketKey, l.description);
  for (const l of fx.october.lines) if (l.ticketKey && !summary.has(l.ticketKey)) summary.set(l.ticketKey, l.description);
  const ticketFields = (k: string): Json => {
    const t = fx.tickets[k];
    const holders = [...new Set((t?.footprints ?? []).filter((f) => f.kind === 'assignee').map((f) => aliasOf(fx, f.personKey)))];
    const fields: Json = { project, issuetype: { id: cp.types.Task }, summary: summary.get(k) ?? k, labels: holders };
    const epic = t?.epicKey ? s.keys[t.epicKey] : undefined;
    if (epic) fields['parent'] = { key: epic };
    return fields;
  };
  await createIssues(d, s, [...logical.tickets, ...logical.octoberTickets].map((k) => ({ logical: k, fields: ticketFields(k) })));
  await createIssues(
    d,
    s,
    logical.sev1Bugs.map((k, i) => ({ logical: k, fields: { project, issuetype: { id: cp.types.Bug }, summary: `Checkout critical bug ${i + 1}`, labels: [SEV1_LABEL] } })),
  );
  s.counts = { issues: Object.keys(s.keys).length, worklogs: s.counts?.worklogs ?? 0, comments: s.counts?.comments ?? 0 };
}

/** Every fixture worklog in a stable order (ticket key, then started). */
function allWorklogs(fx: DemoFixture): { key: string; personKey: string; minutes: number; started: string }[] {
  const out: { key: string; personKey: string; minutes: number; started: string }[] = [];
  for (const key of Object.keys(fx.tickets).sort()) for (const w of fx.tickets[key]!.worklogs) out.push({ key, personKey: w.personKey, minutes: w.minutes, started: w.started });
  return out.sort((a, b) => (a.key === b.key ? (a.started < b.started ? -1 : 1) : a.key < b.key ? -1 : 1));
}

function allComments(fx: DemoFixture): { key: string; personKey: string }[] {
  const out: { key: string; personKey: string }[] = [];
  for (const key of Object.keys(fx.tickets).sort()) for (const f of fx.tickets[key]!.footprints) if (f.kind === 'comment') out.push({ key, personKey: f.personKey });
  return out;
}

async function stepWorklogs(d: SeedDeps, s: SeedState, fx: DemoFixture, deadline: number): Promise<boolean> {
  const list = allWorklogs(fx);
  while (s.cursor.worklog < list.length) {
    if (Date.now() > deadline) return false;
    const w = list[s.cursor.worklog]!;
    const r = await d.call('POST', route`/rest/api/3/issue/${w.key}/worklog?adjustEstimate=leave&notifyUsers=false`, {
      started: jiraStarted(w.started),
      timeSpentSeconds: w.minutes * 60,
      comment: adf(`${aliasOf(fx, w.personKey)}: work on ${w.key}`),
    });
    if (!ok(r)) throw new Error(`worklog on ${w.key}: HTTP ${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
    s.cursor.worklog += 1;
    if (s.cursor.worklog % 10 === 0) await d.save(s);
  }
  s.counts = { ...(s.counts ?? { issues: 0, comments: 0 }), worklogs: list.length } as SeedState['counts'];
  return true;
}

async function stepComments(d: SeedDeps, s: SeedState, fx: DemoFixture): Promise<void> {
  const list = allComments(fx);
  while (s.cursor.comment < list.length) {
    const c = list[s.cursor.comment]!;
    const r = await d.call('POST', route`/rest/api/3/issue/${c.key}/comment?notifyUsers=false`, { body: adf(`${aliasOf(fx, c.personKey)} reviewed the approach on this ticket and left notes for the team.`) });
    if (!ok(r)) throw new Error(`comment on ${c.key}: HTTP ${r.status}`);
    s.cursor.comment += 1;
    await d.save(s);
  }
  s.counts = { ...(s.counts ?? { issues: 0, worklogs: 0 }), comments: list.length } as SeedState['counts'];
}

/** The fixture with this site's real keys (null until the issues exist). */
export function siteFixture(s: Pick<SeedState, 'anchor' | 'keys' | 'checkoutProject'>): DemoFixture | null {
  if (!s.checkoutProject) return null;
  const keys = s.keys;
  return demoFixture(s.anchor, { project: s.checkoutProject.key, key: (k) => keys[k] ?? k });
}

/**
 * Runs pending steps until done, a failure, or `budgetMs`. Returns 'done', 'more' (call again) or 'failed'.
 * Steps 4-5 need the fixture with real keys; steps 1-3 build it.
 */
export async function runSeed(d: SeedDeps, budgetMs: number): Promise<'done' | 'more' | 'failed'> {
  const s = await d.load();
  if (!s) return 'failed';
  const deadline = Date.now() + budgetMs;
  for (const step of SEED_STEPS) {
    if (s.steps[step] === 'done') continue;
    if (Date.now() > deadline) return 'more';
    s.steps[step] = 'running';
    delete s.error;
    await d.save(s);
    try {
      const logicalFx = demoFixture(s.anchor);
      let finished = true;
      if (step === 'invoice-project') await stepInvoiceProject(d, s);
      else if (step === 'checkout-project') await stepCheckoutProject(d, s);
      else if (step === 'issues') await stepIssues(d, s, logicalFx);
      else if (step === 'worklogs') finished = await stepWorklogs(d, s, siteFixture(s)!, deadline);
      else if (step === 'comments') await stepComments(d, s, siteFixture(s)!);
      else if (step === 'workflow') s.gate = await ensureGateWorkflow(d.call, s.invoiceProject!.id, s.invoiceProject!.issueTypeId, 'sr-gate');
      else if (step === 'app-data') {
        const fx = siteFixture(s)!;
        // A fresh start: earlier demo rows (another anchor or other keys) would be adopted otherwise.
        await d.repo.resetVendorData(fx.vendorId);
        const res = await seedDemoAppData(d.repo, fx, [s.actor], d.now());
        await d.onAppData(s.anchor, res.vendorId);
      }
      if (!finished) {
        s.steps[step] = 'pending';
        await d.save(s);
        return 'more';
      }
      s.steps[step] = 'done';
      await d.save(s);
    } catch (e) {
      s.steps[step] = 'failed';
      s.error = { step, message: (e instanceof Error ? e.message : String(e)).slice(0, 400) };
      await d.save(s);
      return 'failed';
    }
  }
  s.finishedAt = d.now();
  await d.save(s);
  return 'done';
}
