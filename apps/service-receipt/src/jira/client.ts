// One small wrapper over requestJira. Paths are always built with the `route` template tag.
import api, { type Route } from '@forge/api';

export interface JiraResponse {
  status: number;
  body: unknown;
}

export type JiraCall = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: Route, body?: unknown) => Promise<JiraResponse>;

/** `as: 'user'` runs as the resolver's caller; `as: 'app'` as the app user. */
export function jiraClient(as: 'app' | 'user'): JiraCall {
  return async (method, path, body) => {
    const client = as === 'user' ? api.asUser() : api.asApp();
    const init: { method: string; headers: Record<string, string>; body?: string } = {
      method,
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    };
    if (body !== undefined) init.body = JSON.stringify(body);
    const res = await client.requestJira(path, init);
    const text = await res.text();
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text;
      }
    }
    return { status: res.status, body: parsed };
  };
}

export const ok = (r: JiraResponse): boolean => r.status >= 200 && r.status < 300;
