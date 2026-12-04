// Offline manifest checks (ARCHITECTURE.md section 3, manifest row; SHARED.md section 2). `forge
// lint` needs a login, so it is run by hand (see DECISIONS.md M2-*); these checks run in npm test.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import * as index from '../../src/index';

const root = (p: string): string => fileURLToPath(new URL(`../../${p}`, import.meta.url));
type Mod = Record<string, unknown> & { key: string };
const manifest = parse(readFileSync(root('manifest.yml'), 'utf8')) as {
  modules: Record<string, Mod[]>;
  resources: { key: string; path: string }[];
  permissions: { scopes: string[] };
  app: Record<string, unknown> & { runtime: { name: string }; licensing?: { enabled: boolean } };
};
const functions = manifest.modules['function'] as (Mod & { handler: string; timeoutSeconds?: number })[];
const fnByKey = new Map(functions.map((f) => [f.key, f]));

const CORE_SCOPES = [
  'read:jira-work', 'write:jira-work', 'read:jira-user', 'manage:jira-configuration', 'manage:jira-project',
  'read:servicedesk-request', 'write:servicedesk-request', 'storage:app',
];
// Teamwork Graph connector and read API (DECISIONS.md M5-2): installing needs an organization admin.
const GRAPH_SCOPES = [
  'write:object:jira', 'read:object:jira', 'delete:object:jira',
  'read:graph:issue:jira', 'read:graph:issue-comment:jira', 'read:graph:pull-request:external', 'read:graph:user:atlassian',
];

describe('manifest.yml (core variant, M3 plus Rovo)', () => {
  it('declares no optional module beyond Rovo and the graph connector: no remotes, endpoints, llm or web triggers (DECISIONS.md M5-1, M5-2)', () => {
    const optional = ['rovo:agentConnector', 'endpoint', 'llm', 'webtrigger'];
    for (const m of optional) expect(manifest.modules[m], m).toBeUndefined();
    expect((manifest as Record<string, unknown>)['remotes']).toBeUndefined();
    expect(manifest.app['rovo']).toBeUndefined();
  });

  it('declares the Rovo agent Checkweigher and one MCP server, both over the three GET actions', () => {
    const actions = manifest.modules['action']!.map((a) => a.key).sort();
    expect(actions).toEqual(['billed-for', 'get-receipt', 'vendor-scorecard']);
    for (const a of manifest.modules['action']!) expect(a['actionVerb'], a.key).toBe('GET');
    const [agent] = manifest.modules['rovo:agent']!;
    expect(agent).toMatchObject({ key: 'checkweigher', name: 'Checkweigher', prompt: 'resource:sr-prompts;agent-prompt.txt' });
    expect([...(agent!['actions'] as string[])].sort()).toEqual(actions);
    expect(manifest.modules['rovo:mcp']).toHaveLength(1);
    expect([...(manifest.modules['rovo:mcp']![0]!['tools'] as string[])].sort()).toEqual(actions);
    expect(existsSync(root('prompts/agent-prompt.txt'))).toBe(true);
  });

  it('has the core scopes plus exactly the Teamwork Graph scopes the connector and Fair-Pay read need', () => {
    expect([...manifest.permissions.scopes].sort()).toEqual([...CORE_SCOPES, ...GRAPH_SCOPES].sort());
  });

  it('declares one graph connector for receipt Documents, with both icons and a connection handler', () => {
    const [c] = manifest.modules['graph:connector']!;
    expect(c).toMatchObject({ key: 'sr-receipts', name: 'Service Receipt receipts', objectTypes: ['atlassian:document'], datasource: { onConnectionChange: { function: 'graph-conn' } } });
    const icons = c!['icons'] as { light: string; dark: string };
    // Icons are inline SVG data URIs (Rovo Search could not load resource icons); each must decode to valid SVG.
    for (const i of [icons.light, icons.dark]) {
      expect(i.startsWith('data:image/svg+xml;base64,'), 'data URI').toBe(true);
      expect(Buffer.from(i.split(',')[1]!, 'base64').toString('utf8')).toMatch(/^<svg[\s\S]*<\/svg>\s*$/);
    }
    expect(fnByKey.get('graph-conn')!.handler).toBe('index.onGraphConnection');
  });

  it('has exactly one sql module and the nodejs24.x runtime, licensing off', () => {
    expect(manifest.modules['sql']).toEqual([{ key: 'main', engine: 'mysql' }]);
    expect(manifest.app.runtime.name).toBe('nodejs24.x');
    expect(manifest.app.licensing).toEqual({ enabled: false });
  });

  it('keeps every key unique and every function key at most 23 characters', () => {
    const keys = Object.values(manifest.modules).flat().map((m) => m.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const f of functions) expect(f.key.length, f.key).toBeLessThanOrEqual(23);
  });

  it('points every module at a declared function whose handler is an export of src/index.ts', () => {
    const refs = Object.entries(manifest.modules)
      .filter(([type]) => type !== 'function')
      .flatMap(([, list]) => list)
      .map((m) => (m['function'] as string | undefined) ?? (m['resolver'] as { function?: string } | undefined)?.function)
      .filter((x): x is string => !!x);
    for (const r of refs) expect(fnByKey.has(r), r).toBe(true);
    for (const f of functions) {
      const [file, exp] = f.handler.split('.');
      expect(file).toBe('index');
      expect(typeof (index as Record<string, unknown>)[exp!], f.handler).toBe('function');
    }
  });

  it('gives the queue consumers 900 s and leaves triggers and resolvers at the 25 s default', () => {
    for (const c of manifest.modules['consumer']!) expect(fnByKey.get(c['function'] as string)!.timeoutSeconds).toBe(900);
    expect(manifest.modules['consumer']!.map((c) => c['queue']).sort()).toEqual(['match-q', 'migrate-q', 'seed-q']);
    for (const t of [...manifest.modules['trigger']!, ...manifest.modules['scheduledTrigger']!]) expect(fnByKey.get(t['function'] as string)!.timeoutSeconds).toBeUndefined();
  });

  it('runs migrations on install and upgrade, and an hourly guard', () => {
    expect(manifest.modules['trigger']![0]!['events']).toEqual(['avi:forge:installed:app', 'avi:forge:upgraded:app']);
    expect(manifest.modules['trigger']!.find((t) => t.key === 'issue-deleted-trigger')).toMatchObject({ function: 'on-issue-deleted', events: ['avi:jira:deleted:issue'] });
    expect(manifest.modules['scheduledTrigger']).toEqual([{ key: 'hourly', function: 'migrate-guard', interval: 'hour' }]);
  });

  it('gives the issue panel its required title and icon, UI Kit rendering, and existing resources', () => {
    const panel = manifest.modules['jira:issuePanel']![0]!;
    expect(panel).toMatchObject({ key: 'sr-panel', render: 'native', title: 'Service Receipt' });
    expect(panel['icon']).toBe('resource:sr-assets;receipt.svg');
    for (const r of manifest.resources) expect(existsSync(root(r.path)), r.path).toBe(true);
    expect(existsSync(root('assets/receipt.svg'))).toBe(true);
  });

  it('does not mark the package as an ES module (it breaks every deployed Forge function)', () => {
    const pkg = JSON.parse(readFileSync(root('package.json'), 'utf8')) as Record<string, unknown>;
    expect(pkg['type']).toBeUndefined();
  });
});
