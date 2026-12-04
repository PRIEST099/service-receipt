// Offline stand-in for @forge/api (aliased in vitest.config.mts). requestJira answers through a
// handler the test installs; `route` builds the same { value } shape as the real one.
export type Route = { readonly value: string };

export function route(strings: TemplateStringsArray, ...params: (string | number | Route)[]): Route {
  let out = strings[0] ?? '';
  params.forEach((p, i) => {
    const v = typeof p === 'object' ? p.value : encodeURIComponent(String(p));
    out += v + (strings[i + 1] ?? '');
  });
  return { value: out };
}

export function assumeTrustedRoute(path: string): Route {
  return { value: path };
}

export type JiraHandler = (as: 'app' | 'user', method: string, path: string, body: unknown) => { status: number; body?: unknown };

let handler: JiraHandler = () => ({ status: 404, body: { errorMessages: ['no handler'] } });
export const calls: { as: 'app' | 'user'; method: string; path: string; body: unknown }[] = [];

export function __setJiraHandler(h: JiraHandler): void {
  handler = h;
  calls.length = 0;
}

function client(as: 'app' | 'user') {
  return {
    async requestJira(path: Route, init: { method?: string; body?: string } = {}) {
      const method = init.method ?? 'GET';
      const body = init.body ? JSON.parse(init.body) : undefined;
      calls.push({ as, method, path: path.value, body });
      const r = handler(as, method, path.value, body);
      const text = r.body === undefined ? '' : JSON.stringify(r.body);
      return { status: r.status, ok: r.status >= 200 && r.status < 300, text: async () => text, json: async () => r.body };
    },
  };
}

const api = { asApp: () => client('app'), asUser: () => client('user') };
export default api;
