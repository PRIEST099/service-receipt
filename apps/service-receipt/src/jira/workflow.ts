// Gate setup on the invoice project's workflow (ARCHITECTURE.md section 5, "Gate" and "Validator attach";
// SHARED.md section 14). Adds the statuses In review, Short-pay approved and Invoice closed, each reached by a
// GLOBAL transition, and attaches our function validator (`sr-gate`) to the last two. Status names are
// site-global, so an existing status with the same name (case-insensitive) is reused. The rule's ARI comes from
// /workflows/capabilities (never hardcoded). The payload is validated first and the write retried on 409.
// Idempotent: a second run finds the statuses, transitions and validators in place and writes nothing.
import { randomUUID } from 'node:crypto';
import { route } from '@forge/api';
import type { JiraCall } from './client';
import { ok } from './client';

export const GATE_STATUSES = [
  { role: 'inReview', name: 'In review', category: 'IN_PROGRESS', gated: false },
  { role: 'shortPay', name: 'Short-pay approved', category: 'IN_PROGRESS', gated: true },
  { role: 'closed', name: 'Invoice closed', category: 'DONE', gated: true },
] as const;

export type GateRole = (typeof GATE_STATUSES)[number]['role'];

export interface GateSetup {
  workflowId: string;
  issueTypeId: string;
  statuses: Record<GateRole, { statusId: string; transitionId: string; name: string }>;
  validatorAttached: boolean;
  ruleId: string;
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The id of an existing status named `name` (case-insensitive), or null. */
async function findStatus(call: JiraCall, name: string): Promise<{ id: string; name: string; category: string } | null> {
  const r = await call('GET', route`/rest/api/3/statuses/search?searchString=${name}&maxResults=50`);
  if (!ok(r)) return null;
  const hit = arr(obj(r.body)['values'])
    .map(obj)
    .find((s) => String(s['name'] ?? '').toLowerCase() === name.toLowerCase());
  return hit ? { id: String(hit['id']), name: String(hit['name']), category: String(hit['statusCategory'] ?? '') } : null;
}

export async function ensureGateWorkflow(call: JiraCall, projectId: string, issueTypeId: string, validatorModuleKey: string): Promise<GateSetup> {
  const caps = await call('GET', route`/rest/api/3/workflows/capabilities?projectId=${projectId}&issueTypeId=${issueTypeId}`);
  if (!ok(caps)) throw new Error(`workflow capabilities: HTTP ${caps.status}`);
  const rule = arr(obj(caps.body)['forgeRules']).map(obj).find((r) => String(r['id'] ?? '').endsWith(`/static/${validatorModuleKey}`));
  if (!rule) throw new Error(`the ${validatorModuleKey} validator is not offered for this workflow yet (is the app deployed with it?)`);
  const ruleId = String(rule['id']);
  const ruleKey = String(rule['ruleKey'] ?? 'forge:expression-validator');

  for (let attempt = 0; attempt < 5; attempt++) {
    const read = await call('POST', route`/rest/api/3/workflows?expand=values.transitions`, { projectAndIssueTypes: [{ projectId, issueTypeId }] });
    if (!ok(read)) throw new Error(`read workflow: HTTP ${read.status}`);
    const body = obj(read.body);
    const wf = obj(arr(body['workflows'])[0]);
    if (!wf['id']) throw new Error('no workflow for the invoice project');
    const siteStatuses = arr(body['statuses']).map(obj);
    const wfStatuses = arr(wf['statuses']).map(obj);
    let transitions = arr(wf['transitions']).map(obj);
    const newStatuses: Json[] = [];
    const roleRefs = {} as Record<GateRole, string>;
    let changed = false;

    for (const [i, g] of GATE_STATUSES.entries()) {
      // A status already in this workflow with the name, else a site status with the name, else a new one.
      const inWf = siteStatuses.find((s) => String(s['name']).toLowerCase() === g.name.toLowerCase() && wfStatuses.some((w) => w['statusReference'] === s['statusReference']));
      let ref = inWf ? String(inWf['statusReference']) : '';
      if (!ref) {
        const existing = await findStatus(call, g.name);
        ref = existing ? existing.id : randomUUID();
        if (existing) newStatuses.push({ id: existing.id, statusReference: existing.id, name: existing.name, statusCategory: existing.category || g.category, description: '' });
        else newStatuses.push({ statusReference: ref, name: g.name, statusCategory: g.category, description: 'Service Receipt' });
        wfStatuses.push({ statusReference: ref, layout: { x: 400 + i * 220, y: 420 }, properties: {}, deprecated: false });
        changed = true;
      }
      roleRefs[g.role] = ref;
      // A GLOBAL transition into it.
      let t = transitions.find((x) => x['type'] === 'GLOBAL' && x['toStatusReference'] === ref);
      if (!t) {
        const nextId = String(Math.max(0, ...transitions.map((x) => Number(x['id']) || 0)) + 10);
        t = { id: nextId, type: 'GLOBAL', toStatusReference: ref, links: [], name: g.name, description: '', actions: [], validators: [], triggers: [], properties: {} };
        transitions = [...transitions, t];
        changed = true;
      }
      if (g.gated) {
        const validators = arr(t['validators']).map(obj);
        if (!validators.some((v) => obj(v['parameters'])['key'] === ruleId)) {
          const withRule = { ...t, validators: [...validators, { ruleKey, parameters: { key: ruleId, config: '{}', disabled: 'false', tag: '' } }] };
          transitions = transitions.map((x) => (x === t ? withRule : x));
          changed = true;
        }
      }
    }

    if (changed) {
      const used = new Set(wfStatuses.map((s) => String(s['statusReference'])));
      const statuses = [
        ...siteStatuses
          .filter((s) => used.has(String(s['statusReference'])) && !newStatuses.some((n) => n['statusReference'] === s['statusReference']))
          .map((s) => ({ id: s['id'], name: s['name'], statusCategory: s['statusCategory'], statusReference: s['statusReference'], description: s['description'] ?? '' })),
        ...newStatuses,
      ];
      const payload = {
        statuses,
        workflows: [{ id: wf['id'], version: wf['version'], description: wf['description'] ?? '', startPointLayout: wf['startPointLayout'], statuses: wfStatuses, transitions }],
      };
      const val = await call('POST', route`/rest/api/3/workflows/update/validation`, { payload, validationOptions: { levels: ['ERROR'] } });
      const errors = arr(obj(val.body)['errors']);
      if (!ok(val) || errors.length) throw new Error(`workflow validation: ${JSON.stringify(errors).slice(0, 300) || `HTTP ${val.status}`}`);
      const upd = await call('POST', route`/rest/api/3/workflows/update`, payload);
      if (upd.status === 409) {
        await sleep(1500 * (attempt + 1));
        continue;
      }
      if (!ok(upd)) throw new Error(`workflow update: HTTP ${upd.status} ${JSON.stringify(upd.body).slice(0, 300)}`);
      continue; // read again so the ids below are the stored ones
    }

    // Nothing left to change: report the stored ids.
    const byRef = new Map(siteStatuses.map((s) => [String(s['statusReference']), s]));
    const statuses = {} as GateSetup['statuses'];
    for (const g of GATE_STATUSES) {
      const ref = roleRefs[g.role];
      const s = byRef.get(ref);
      const t = transitions.find((x) => x['type'] === 'GLOBAL' && x['toStatusReference'] === ref);
      statuses[g.role] = { statusId: String(s?.['id'] ?? ref), transitionId: String(t?.['id'] ?? ''), name: String(s?.['name'] ?? g.name) };
    }
    return { workflowId: String(wf['id']), issueTypeId, statuses, validatorAttached: true, ruleId };
  }
  throw new Error('workflow update kept conflicting (409); try again');
}
