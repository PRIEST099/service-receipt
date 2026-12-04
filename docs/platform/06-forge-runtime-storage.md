# 06 — Forge core platform, runtime, storage (verified 2026-12-02)

`D` = `https://developer.atlassian.com/platform/forge`. "src" = read from the published npm tarball. Anything not confirmed is marked **UNVERIFIED**.

## 1. Toolchain

| Item | Fact | Source |
|---|---|---|
| CLI | `@forge/cli` **16.0.0** (2026-11-23). `npm i -g @forge/cli@latest`. Each version supported 6 months; <=13.2.0 dies 2027-02-03 | `npm view`, D/cli-reference/, D/changelog |
| Node for CLI | engines `^22.23.4 \|\| ^24.22.1 \|\| >=26.12.1`. **This machine has v26.8.2 -> out of range; `nvm use 24`** | npm, D/getting-started/ |
| Login | `forge login` needs a **scoped** API token (id.atlassian.com -> "Create API token with scopes" -> app Forge). `--token` flag removed in 16; use `--read-token` (stdin) or env `FORGE_EMAIL` + `FORGE_API_TOKEN` | D/getting-started/, D/cli-reference/login/ |
| Non-interactive | Auto-on when an AI agent runs the CLI: missing input => `MISSING_INPUT` error listing flags. `--non-interactive`, `FORGE_NON_INTERACTIVE=on\|off` | D/cli-reference/ |
| `forge lint` | **Needs login and a registered `app.id`** (command is `.requireAppId()`, auth default true; only assistant/skills/settings/storage/autocomplete/login skip auth). Flags `--fix`, `-e`. Runs automatically before deploy/tunnel | src `register-lint-command.js`, D/cli-reference/lint/ |

SDK versions (npm, today): `@forge/api` 8.5.1, `@forge/resolver` 2.0.2, `@forge/bridge` 7.4.0, `@forge/react` 12.6.0, `@forge/sql` 4.0.11, `@forge/kvs` 2.1.3, `@forge/events` 3.0.11, `@forge/llm` 1.1.0, `@forge/realtime` 1.0.3, `@forge/object-store` 3.1.1.

## 2. Scaffold

```
forge create [app-name] -t <template> | --preset <id>  -d <dir> -s <developer-space-uuid> -y --skip-dependencies
```
- Requires a **Developer Space** (`forge developer-spaces list`) and terms/billing acceptance (`-y`). App name <= 60 chars. (D/cli-reference/create/, src)
- Presets: `jira-global-page-issue-panel`, `jira-admin-page-issue-panel`, `confluence-macro-global-settings`, `rovo-agent-skill`, `global-ui-jira-issue-panel`.
- 163 templates (live index: `https://forge-templates-bifrost.prod-east.frontend.public.atl-paas.net/assets/templates.json`). Pattern `<product>-<module>-(ui-kit|custom-ui)`, e.g. `jira-issue-panel-ui-kit`, `jira-global-page-custom-ui`, `jira-workflow-validator`, `jira-service-management-*`, plus `blank`, `webtrigger`, `scheduled-trigger`, `product-trigger`, `action-rovo`, `rovo-agent-rovo`, `global-ui`, `teamwork-graph-smart-links`.
- `blank` has only a function: run `forge module add` (Preview) before first deploy. (D/getting-started/)
- Current template manifest default: `runtime: {name: nodejs24.x, memoryMB: 256, architecture: arm64}`.

## 3. Manifest `app`

```yaml
app:
  id: ari:cloud:ecosystem::app/<uuid>
  runtime:
    name: nodejs24.x        # recommended; nodejs22.x / nodejs20.x also valid
    architecture: arm64     # default x86_64
    memoryMB: 512           # 128-1024, default 512; per-function override via function.runtime.memoryMB
  licensing:
    enabled: false          # true = paid Marketplace licensing. KEEP FALSE for link-shared apps
  storage:
    entities: [...]         # custom entities (section 6)
  package:
    extraFiles: ["data/**"]
  rovo:                     # only if rovo:skill / rovo:mcp exist
    tag: acme               # <= 8 chars
    description: ...        # <= 100 chars
    keywords: [a, b]        # combined <= 50 chars
```
(D/manifest-reference/) Manifest max 200 KB; 150 modules; function key <= 23 chars; handler = `file.export` under `src/`.

**`app.rovo` gotcha (verified by running ajv on the schema shipped in CLI 16.0.0, `@forge/manifest` 13.9.1, and 13.10.0-next.3):** `/app must NOT have additional properties {"additionalProperty":"rovo"}`. The docs describe it (announced 2026-11-27, enforced 2027-01-05, skill names <= 55 chars) but the released CLI schema rejects it. Until a newer CLI ships, omit it or expect lint failure. End-to-end deploy with it: **UNVERIFIED**.

## 4. Environments, deploy, share

- `forge create` makes development / staging / production; CLI defaults to development (title suffix `(DEVELOPMENT)`). No `forge tunnel` on staging; no tunnel or `forge logs` on production. (D/environments-and-versions/)
- Variables are per-environment and need a redeploy: `forge variables set KEY v`; secrets `forge variables set --encrypt --read-secret-value KEY` (stdin). In tunnel use `FORGE_USER_VAR_KEY`.
- Production: `forge deploy -e production` then `forge install -e production -s <site> -p Jira --confirm-scopes`; upgrades `forge install --upgrade`.
- **Share with judges** (D/distribute-your-apps/): deploy to production -> developer console -> Distribution -> Edit -> **Sharing** (not "Sharing within organization") -> pick Atlassian apps -> copy installation link. Installer must be site admin. **Apps with `licensing.enabled: true` or submitted to Marketplace cannot be link-shared.** Selecting both Jira and Confluence means the site needs both.
- Demo site: `forge site provision` (one per developer, 90 days, enterprise Jira/Confluence/JSM/Rovo with seeded data), `forge install --demo-site` / `-d` (cannot combine with `--site`). Pool can be at capacity. (D/provision-a-demo-development-site/)
- `forge tunnel`: Cloudflare, no Docker; app must already be deployed + installed in development; manifest edits need `forge deploy` (and `forge install --upgrade` for scope/module changes); Chrome/Firefox only for UI. `--local-storage` (EAP, needs Docker) mocks KVS/SQL. (D/tunneling/)

## 5. Invocation limits (D/limits-invocation/)

| Limit | Value |
|---|---|
| Resolver / product trigger / UI function | **25 s** |
| Web trigger, action, `rovo:agentConnector` | 55 s |
| Consumer or scheduledTrigger function | default 55 s, up to **900 s** via `timeoutSeconds` (only for functions referenced solely by those modules; lowest value wins if shared) |
| Single outbound fetch in long-running function | 180 s |
| Memory / `/tmp` | 1024 MB max / 512 MB |
| Invocation payload | 5 MB; **frontend `invoke` request 500 KB**, response 5 MB |
| Rate | 1,200/min per user; 7,000/min and 300/s per install |
| Egress / logs | 100 requests and 100 log lines per runtime minute per invocation |

Pricing (D/forge-platform-pricing/): free monthly 200,000 GB-s functions, 0.1 GB KVS read + 0.1 GB write, SQL 1 compute-hour + 100k requests + 730 GB-hours, Object Store 5,000 requests. **LLM has no free allowance.**

## 6. Storage

### Forge SQL (GA; TiDB/MySQL dialect) — D/storage-reference/sql/
```yaml
modules:
  sql:
    - key: main
      engine: mysql      # only value; one per app; adding it = major version upgrade
```
No scope needed (official sample has none). One database per installation.
```ts
import sql, { migrationRunner, errorCodes } from '@forge/sql';
migrationRunner
  .enqueue('v001_create_runs', `CREATE TABLE IF NOT EXISTS runs (id BIGINT PRIMARY KEY AUTO_RANDOM, k VARCHAR(64) NOT NULL)`)
  .enqueue('v002_idx', `CREATE INDEX IF NOT EXISTS idx_k ON runs (k)`);
export const runMigration = async () => { await migrationRunner.run(); };   // run() returns string[]; .list() shows status
const r = await sql.prepare<{id:number}>('SELECT id FROM runs WHERE k = ?').bindParams('x').execute(); // r.rows
await sql.executeRaw('SELECT 1');   // also sql.executeDDL(q)
```
- Only one `migrationRunner` invocation per app. Recommended: `trigger` on `avi:forge:installed:app` pushes to a queue, consumer with `timeoutSeconds: 900` runs it; add an hourly `scheduledTrigger` too because `avi:forge:upgraded:app` fires only on **major** upgrades. Schema is not present the instant the app installs: guard reads. (D/storage-reference/sql-api-schema/)
- **No transactions, no foreign keys, one statement per call** (D/storage-reference/sql-migration-guide/, D/limits-sql/). `SET autocommit`, `USE`, SQL `PREPARE`, multi-statement => `SQL_POLICY_VIOLATION` (D/storage-reference/sql-query-policy/).
- Limits: data 1 GiB prod / 256 MiB staging / **128 MiB dev**; 200 tables; 150 DML rps; **25 DDL per minute**; row 6 MiB; request 1 MiB; response 4 MiB; 16 MiB memory per query; SELECT timeout 5 s, write 10 s, DDL 20 s; 62.5 s total query time per minute.
- Results are JSON: dates come back as strings. Avoid `AUTO_INCREMENT` (use `AUTO_RANDOM` or `BINARY(16)` UUID).

### KVS + Custom Entities (GA) — `@forge/kvs`, scope `storage:app`
```ts
import { kvs, WhereConditions, Sort, Filter, FilterConditions } from '@forge/kvs';
await kvs.set('k', {a:1}, { ttl: {unit:'DAYS', value:7}, keyPolicy: 'FAIL_IF_EXISTS' });
await kvs.get('k'); await kvs.delete('k'); await kvs.setSecret('s', 'v'); await kvs.getSecret('s');
await kvs.query().where('key', WhereConditions.beginsWith('run:')).limit(100).cursor(c).getMany(); // {results,nextCursor}
await kvs.transact().set('a',1).delete('b').execute();          // <= 25 ops, 4 MB, unique keys
await kvs.batchSet([{key,value}]);                               // also batchGet / batchDelete
await kvs.entity('run').set('id1', {projectKey:'P', score:3});
await kvs.entity('run').query().index('by-project-score', {partition:['P']})
  .where(WhereConditions.greaterThan(1)).sort(Sort.DESC).getMany();
```
```yaml
app:
  storage:
    entities:
      - name: run
        attributes: { projectKey: {type: string}, score: {type: integer} }
        indexes:
          - projectKey
          - name: by-project-score
            partition: [projectKey]
            range: [score]
```
- Limits (D/limits-kvs-ce/): key <= 500 chars, regex `/^(?!\s+$)[a-zA-Z0-9:._\s-#]+$/`; value 240 KiB; depth 31; 1000 rps; 4000 read + 4000 write units/min (10 KB units, so batch). 20 entities, 7 indexes, 50 attributes each. Query default 10, max 100 (one doc comment says 20).
- TTL max 1 year; expired data may linger up to 48 h.
- **Entities/attributes cannot be deleted after deploy; indexes undeletable once in staging/production. Index build takes >= 5 min and blocks installs until ACTIVE** (`forge storage entities indexes list -e <env>`). (D/storage-reference/entities-manifest/)
- Real exports are `WhereConditions.greaterThan` and `Sort.DESC` (src `@forge/kvs` 2.1.3); some doc examples show `isGreaterThan` / `SortOrder`, which do not exist. Partition values must be given in declared order. `Filter().and/.or` are in-memory filters (pages can come back empty with a cursor). (D/storage-reference/entities-api-query/)

### Object Store (**Preview**) — `@forge/object-store`
`modules.objectStore: [{key: fos, storageClass: standard}]` (major upgrade). `import fos from '@forge/object-store'`: `get`, `delete`, `copy`, `touch`, `createUploadUrl({key,length,checksum,checksumType})`, `createDownloadUrl(key)`. Bytes go via pre-signed URL (1 h) or UI Kit file picker / `useObjectStore`; object 1 GB; 5,000 req/min; not on Bitbucket. (D/storage-reference/object-store-api/)

## 7. Async events, schedules, web triggers

```yaml
modules:
  consumer:
    - key: job-consumer
      queue: job-queue
      function: worker
  function:
    - key: worker
      handler: worker.handler
      timeoutSeconds: 900
```
```ts
import { Queue, AsyncEvent, InvocationError, InvocationErrorCode } from '@forge/events';
const queue = new Queue({ key: 'job-queue' });
const { jobId } = await queue.push({ body: { id: 1 }, delayInSeconds: 5, concurrency: { key: 'k', limit: 1 } });
export async function handler(event: AsyncEvent, context) {      // plain export, NOT a Resolver
  if (mustRetry) return new InvocationError({ retryAfter: 60, retryReason: InvocationErrorCode.FUNCTION_RETRY_REQUEST, retryData: {} });
}
await queue.getJob(jobId).getStats();   // {success, inProgress, failed}; .cancel()
```
- **`body` wrapper is mandatory** (`push({})` throws "Event body must be an object."); the SQL doc's `queue.push({})` sample is wrong for 3.x (src `@forge/events`). Read `event.body`, never `event.payload`.
- Limits (D/limits-async-events/): 50 events/push, 500 events/min, 200 KB per push (**100 KB per event when timeout > 55 s**), `retryData` 4 KB, delay <= 900 s, chain depth 1000. At-least-once delivery, 24 h retention, auto-retry with backoff => make consumers idempotent. No scope needed. (D/runtime-reference/async-events-api/)
- `scheduledTrigger`: `interval: fiveMinute|hour|day|week`; **max 5 per app, only 1 `fiveMinute`**; first run ~5 min after deploy; no retry; no user context; duplicates possible; editing any one resets all. Optional `filter: {appIsLicensed: true}`. (D/manifest-reference/modules/scheduled-trigger/)
- `webtrigger`: `{key, function, urlFormat: v2, response: {type: dynamic}}`. "static vs dynamic" is the **response type**: static returns only manifest-declared `outputs` via `{outputKey}` and keeps Runs on Atlassian; dynamic (default) counts as egress => major version. URL is stable per module+site+environment: `forge webtrigger create` or `webTrigger.getUrl('key')` from `@forge/api`. v2 URL: `https://<id>.webtrigger.atlassian.app/public/<token>`. **Unauthenticated: validate a secret header yourself**; `asUser()` unavailable. Request `{method, headers: {k: [v]}, body: string, path, userPath, queryParameters}`; response `{statusCode, headers: {k: [v]}, body}`. (D/manifest-reference/modules/web-trigger/, D/events-reference/web-trigger/)
- `request.authentication: hmacSharedSecret | none` exists in the CLI schema and the official `webtrigger` template (`none`) but is undocumented (RFC-141): **UNVERIFIED** behaviour.

## 8. Forge LLMs — `@forge/llm` 1.1.0 (no Preview banner; Atlassian blog says GA)

```yaml
modules:
  llm:
    - key: llm
      model: [claude]     # only family; adding = major version upgrade; lint --fix can add it
```
```ts
import { chat, stream, list } from '@forge/llm';
const res = await chat({ model: 'claude-haiku-5-5', max_completion_tokens: 1024,
  messages: [{ role: 'system', content: '...' }, { role: 'user', content: '...' }], tools, tool_choice: 'auto' });
res.choices[0].message.content; res.choices[0].message.tool_calls; res.usage;   // errors: err.context?.responseText
```
- Active models: `claude-haiku-4-5-20251001`, `claude-haiku-5-5`, `claude-sonnet-4-6`, `claude-sonnet-5`, `claude-sonnet-5-5`, `claude-opus-4-6`/`4-7`/`4-8`/`5`/`5-5`. `claude-sonnet-4-5-20250929` was removed 2026-11-30. Prefer `list()` over hard-coding. (D/runtime-reference/forge-llms-models/)
- **Do not send `temperature`/`top_p`** to opus-4-7, opus-4-8, opus-5, opus-5-5, sonnet-5, sonnet-5-5, haiku-5-5; never both together. Text only.
- Cost per 1M tokens in/out (billed to the developer): Haiku 5.5 $0.50/$2.50; Haiku 4.5 $1/$5; Sonnet 5 and 5.5 $2/$10; Sonnet 4.6 $3/$15; Opus 5.5 $4/$20; other Opus $5/$25. (D/runtime-reference/forge-llms-api-pricing/)
- Limits: 100 requests/min and 500k tokens/min per installation; inference up to 5 min only inside a consumer with `timeoutSeconds >= 300`; otherwise the 25 s / 55 s function limit applies. Context: Haiku 200K/64K, Sonnet and Opus 1M/128K. (D/limits-llm/)
- Pattern for UI: resolver pushes to queue -> consumer calls `chat` -> publishes via Realtime. (D/llm-long-running-process-with-forge-realtime/)

## 9. Forge Realtime — `@forge/realtime` 1.0.3 (GA per community announcement; no manifest module documented)

```ts
// backend
import { publish, publishGlobal, signRealtimeToken } from '@forge/realtime';
const { token } = await signRealtimeToken('chan', { accountId });        // claims must match exactly on both sides
await publishGlobal('chan', { status: 'done' }, { token });
// frontend
import { realtime } from '@forge/bridge';
const sub = await realtime.subscribeGlobal('chan', (payload) => {}, { token, replaySeconds: 30 });
sub.unsubscribe();
```
- `publish`/`subscribe` are scoped to the same module and same issue/page; widen with `contextOverrides: [Jira.Project]` (import from `@forge/bridge/realtime`).
- **`publish()` only works in functions invoked from the frontend. Consumers, triggers and web triggers must use `publishGlobal` + `subscribeGlobal` with a signed token**, otherwise any app user can listen.
- 50 ops/s per installation (subscribe + publish + sign), payload 1 MB. `eventId` is null when nobody is subscribed. Jira, Confluence, Bitbucket contexts. (D/runtime-reference/realtime-events-api/, D/limits-realtime/)
- Scope requirement: none documented; the official sample has `read:app-global-channel:realtime` commented out: **UNVERIFIED**.

## 10. Bundling and monorepos

- Default bundler is Webpack 5 (`@forge/bundler` 7.3.3) with standard node resolution; ts-loader uses `onlyCompileBundledFiles`, excludes only paths containing `node_modules`.
- **Tested locally with that exact webpack config** (not a full `forge deploy`): an entry in `apps/app/src/index.ts` successfully bundled (a) a symlinked workspace package exporting raw `.ts`, (b) a prebuilt CJS workspace package, (c) a relative import outside the app directory, (d) a `.ts` file outside the workspace. So imports outside the app dir and npm-workspace packages do bundle.
- Caveats: full deploy/tunnel in a workspace is **UNVERIFIED** (community threads report tunnel trouble with hoisted deps); a `tsconfig.json` with `rootDir`/`include` may reject outside files; keep one copy of each `@forge/*` package; `manifest.yml`, `src/` handlers and resource `path`s must stay inside the app dir; `package.extraFiles` globs are app-relative.
- Escape hatch (Preview): `app.package: {bundler: manual@2026, path: dist}` uploads your own build as-is (all functions; ship `node_modules` or single-file bundle; no type/lint safety; tunnel watches `dist`). (D/manifest-reference/packaging/)
- Custom UI resources are any static build directory, so any monorepo tooling works there.

Doc inconsistency: the SQL schema page says scheduled-trigger functions cap at 55 s; the limits and module pages allow 900 s with `timeoutSeconds`.
