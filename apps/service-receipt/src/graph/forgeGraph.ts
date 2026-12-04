// Forge bindings for the graph layer: the Teamwork Graph SDK, KVS, the site URL, and the read API as the caller.
import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { graph } from '@forge/teamwork-graph';
import { forgePorts } from '../platform/forgePorts';
import type { GraphClient, Kv, PushDeps } from './connector';
import type { TwgCall } from './fairPayGraph';

export const forgeKv: Kv = {
  get: async <T>(k: string) => (await kvs.get<T>(k)) ?? undefined,
  set: async (k, v) => {
    await kvs.set(k, v as never);
  },
  delete: async (k) => {
    await kvs.delete(k);
  },
};

export const forgeGraphClient = graph as unknown as GraphClient;

/** The site's base URL, read on each push (never cached in module scope: a warm runtime may serve another site). */
export async function siteUrl(): Promise<string> {
  const res = await api.asApp().requestJira(route`/rest/api/3/serverInfo`, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`serverInfo HTTP ${res.status}`);
  const base = String(((await res.json()) as { baseUrl?: string }).baseUrl ?? '').replace(/\/+$/, '');
  if (!/^https:\/\/[^/\s]+$/.test(base)) throw new Error('serverInfo returned no https base URL');
  return base;
}

/** The request's issue id and reporter, read as the app. */
export async function requestInfo(issueKey: string): Promise<{ issueId: string; reporter: string | null } | null> {
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}?fields=reporter`, { headers: { Accept: 'application/json' } });
  if (!res.ok) return null;
  const b = (await res.json()) as { id?: unknown; fields?: { reporter?: { accountId?: unknown } } };
  if (typeof b.id !== 'string') return null;
  const reporter = b.fields?.reporter?.accountId;
  return { issueId: b.id, reporter: typeof reporter === 'string' ? reporter : null };
}

/** Whether an account can browse an issue right now (Jira's permission check, as the app). */
export async function canBrowse(accountId: string, issueId: string): Promise<boolean | null> {
  const res = await api.asApp().requestJira(route`/rest/api/3/permissions/check`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ accountId, projectPermissions: [{ permissions: ['BROWSE_PROJECTS'], issues: [Number(issueId)] }] }),
  });
  if (!res.ok) return null;
  const b = (await res.json()) as { projectPermissions?: { permission?: string; issues?: number[] }[] };
  return (b.projectPermissions ?? []).some((p) => p.permission === 'BROWSE_PROJECTS' && (p.issues ?? []).map(String).includes(String(issueId)));
}

export const pushDeps = (): PushDeps => ({ ports: forgePorts(), kv: forgeKv, graph: forgeGraphClient, siteUrl, requestInfo, canBrowse });

/** The Teamwork Graph read API as the resolver's caller (the read API has no app-level access). */
export const userTwg: TwgCall = async (query, variables, operationName) => {
  const res = await api.asUser().requestTeamworkGraph(query, variables, operationName);
  return (await res.json()) as Awaited<ReturnType<TwgCall>>;
};
