// Binds the admin handlers to @forge/resolver with the Forge adapters.
import Resolver from '@forge/resolver';
import { ensureSchema } from '../db/migrate';
import { jiraClient } from '../jira/client';
import { forgePorts } from '../platform/forgePorts';
import { getSeed, saveSeed } from '../platform/seedStore';
import { getOwnDataMeta, getSetup, saveOwnDataMeta, saveSetup } from '../platform/settings';
import { createAdminHandlers, type AdminContext } from './admin';
import { forgeGraphClient, forgeKv, pushDeps } from '../graph/forgeGraph';

export function adminResolver() {
  const handlers = createAdminHandlers({
    ports: forgePorts(),
    userJira: jiraClient('user'),
    ensureSchema: () => ensureSchema(),
    getSeed,
    saveSeed,
    getSetup,
    saveSetup,
    graph: { kv: forgeKv, client: forgeGraphClient, push: pushDeps() },
    ownData: { appJira: jiraClient('app'), getMeta: getOwnDataMeta, saveMeta: saveOwnDataMeta },
  });
  const resolver = new Resolver();
  for (const [name, fn] of Object.entries(handlers)) {
    resolver.define(name, (req) => (fn as (r: { payload?: unknown; context?: AdminContext }) => Promise<unknown>)({ payload: req.payload, context: req.context as AdminContext }) as Promise<Record<string, unknown>>);
  }
  return resolver.getDefinitions();
}
