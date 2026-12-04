# 04 — Forge Remote Agents (`rovo:agentConnector`, A2A 1.0)

Verified 2026-12-02 against live docs + starter repo. "UNVERIFIED" = not confirmed in a primary source.

**Sources**
- [REF] https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-agent-connector/ (updated Oct 9 2026)
- [GUIDE] https://developer.atlassian.com/platform/forge/remote-agents-in-jira/ (updated Nov 27 2026)
- [REMOTE] https://developer.atlassian.com/platform/forge/remote/essentials/ · [APIS] .../remote/calling-product-apis/
- [ENDPOINT] .../manifest-reference/endpoint/ · [REMOTES] .../manifest-reference/remotes/ · [LIMITS] .../limits-invocation/
- [STARTER] https://github.com/atlassian-labs/explore-forge-remote-agent (official, Apache-2.0, pushed Dec 1 2026; older twin: ibuchanan/explore-jira-agent-assignment)
- [CG] https://codegeist2026.devpost.com (rules, updates) · [SUPPORT] https://support.atlassian.com/jira-software-cloud/docs/collaborate-on-work-items-with-ai-agents/

## 1. Status
- Docs carry **no Preview/EAP label** (nav labels other modules "(Preview)"/"(EAP)"); EAP used A2A 0.3, now "the only valid value is 1.0" [REF]. The 0.3 guide and migration guide now 404. Explicit GA changelog entry: UNVERIFIED.
- Only `productContexts: [jira]` is supported [REF].
- Codegeist bonus "Best Agents – Rovo/Assignable agents" (6 x $1,500) accepts apps with `rovo:agentConnector` [CG rules].
- Webinar "Explore Forge Remote Agents": Dec 3 2026 2:30pm PST (Caterina Curti, Lars Klint). No slides/recording yet; listed materials = [GUIDE], [REF], a2a-protocol.org, [STARTER]. https://ace.atlassian.com/events/details/atlassian-atlassian-developers-presents-codegeist-2026-explore-forge-remote-agents/

## 2. Architecture
Jira → (A2A 1.0 JSON-RPC 2.0, HTTPS POST) → Forge app (manifest only, zero code) → your remote at `remotes.baseUrl + endpoint.route.path`, with `Authorization: Bearer <FIT>` and optional OAuth token headers. Jira always initiates; remote reaches Jira only via REST.

## 3. Manifest (exact, merged from [REF] + [STARTER])
```yaml
app:
  id: ari:cloud:ecosystem::app/<uuid>
  runtime: { name: nodejs24.x }
environment:
  variables: [REMOTE_BASE_URL]          # resolved from shell env at deploy
modules:
  rovo:agentConnector:
    - key: my-agent                     # ^[a-zA-Z0-9_-]+$
      name: My Agent                    # max 30 chars
      description: What it does
      icon: resource:agent-resources;icons/agent.svg   # or absolute URL
      conversationStarters: ["Triage this work item"]  # optional
      productContexts: [jira]           # mandatory, jira only
      protocols:
        agent2Agent:
          version: "1.0"                # mandatory, only valid value
          jsonRpcTransport:
            endpoint: a2a-json-rpc      # endpoint key
            streaming: false            # true => SendStreamingMessage + SSE
  endpoint:
    - key: a2a-json-rpc                 # max 23 chars
      remote: agent-remote
      route: { path: /a2a/json-rpc }
      auth:
        appSystemToken: { enabled: true }   # -> x-forge-oauth-system
        appUserToken: { enabled: true }     # -> x-forge-oauth-user
remotes:
  - key: agent-remote                   # max 23 chars
    baseUrl: ${REMOTE_BASE_URL}
    operations: [compute]               # omit => Forge assumes remote stores end-user data
resources:
  - key: agent-resources
    path: resources
permissions:
  scopes:
    - read:jira-work                    # required for the agent to function [REF]
    - read:app-system-token             # required if appSystemToken enabled
    - read:app-user-token               # required if appUserToken enabled
    - write:jira-work                   # only if remote comments/transitions
```
- [GUIDE] sample shows `route: /a2a/json-rpc` (string); [ENDPOINT] and [STARTER] use `route: {path}` — use the object form.
- Optional: `trigger` with `events: [avi:forge:installed:app]` + `endpoint:` (POST to remote, 5 s timeout, 4 retries [REMOTE]); `jira:adminPage` with `useAsConfig: true` for tenant mapping [GUIDE].
- [STARTER] also sets undocumented `agent2Agent.extensions: [{uri: https://a2ui.org/a2a-extension/a2ui/v0.9, description: A2UI, required: false}]` for A2UI cards (catalog `com.atlassian.agentic-jira/v0_9/v1`). Not in [REF] — experimental.

## 4. What the remote must implement
One POST route. JSON-RPC methods (PascalCase, A2A 1.0) [GUIDE]:
| Method | When | Response |
|---|---|---|
| `SendMessage` | any invocation; chat follow-ups | `result.task` (single task) |
| `GetTask` `{id}` | Jira polls active tasks | task object in `result` |
| `CancelTask` `{id}` | user cancels | task with `TASK_STATE_CANCELED`, or error |
| `SendStreamingMessage` | only if `streaming: true` | `text/event-stream`; each `data:` is a JSON-RPC response whose `result` has exactly one of `task`/`statusUpdate`/`artifactUpdate`/`message` |
| `SubscribeToTask` `{id}` | SSE reconnect | SSE starting with current task |

- "You do not need a full A2A implementation" [GUIDE]. **No agent-card endpoint needed**: [STARTER] serves only `/a2a/json-rpc` + `/healthz` and 404s all else; Jira takes name/description/icon from the manifest. (An `AgentCard` object is only a constructor arg for `@a2a-js/sdk`.)
- `GetTask` must exist even with streaming [GUIDE].
- States: `TASK_STATE_SUBMITTED|WORKING|INPUT_REQUIRED|AUTH_REQUIRED|COMPLETED|FAILED|CANCELED|REJECTED|UNSPECIFIED`; roles `ROLE_USER`/`ROLE_AGENT`. Terminal tasks cannot restart; create a new task (same `contextId` on retry).
- Initial messages have **no `contextId`** — remote must mint `contextId` + task id. One active task per context; return exactly one task per message.
- Errors: `-32001` TaskNotFound (GetTask), `-32002` TaskNotCancelable, `-32004` UnsupportedOperation (SubscribeToTask on terminal task), with `google.rpc.ErrorInfo` in `error.data`.
- Markdown in message text is rendered; `<details><summary>` collapsed sections supported (not `<details open>`) [REF].

## 5. Invocation payload
`params.message.parts = [{text}, {data}]` (chat: text part only, no `invocationType`). ADF is flattened to plain text.
`data`: `userAccountId`, `agentAccountId` (or `"UNKNOWN"`), `invocationType`, `issue.id`, `issue.fields.{key,summary,description}`, `comment.{id,body}` (mentions), `automation.prompt`.

| invocationType | How users configure/trigger it | Notes |
|---|---|---|
| `ISSUE_ASSIGNMENT` | Assignee field / work item **Agents** picker | agent stays assigned after completion |
| `ISSUE_COMMENT_MENTION` | `@Agent Name` in a comment | does not assign; each mention = new context; comment body only in `data.comment.body` |
| `ISSUE_WORKFLOW_ASSIGNMENT` | Workflow editor → transition → Add rule → **Trigger agent** → Add agent (+ optional prompt); team-managed: board column ••• → Add agents [SUPPORT] | prompt arrives in text under `Additional Context:`; new status NOT in payload; fires after transition. Needs space admin + Edit workflows |
| `ISSUE_MANUAL_TRIGGER` | manual trigger with optional prompt | UI path UNVERIFIED |
| `AUTOMATION` | Jira Automation rule action | prompt in `data.automation.prompt`; `issue` may be absent. Exact action name UNVERIFIED |
| (none) | Rovo Chat → pick agent from dropdown | text only |

Text part may be prefixed `Space Instructions:` (admin-set) and suffixed `Relevant Context for This Task` = list of `- Title: URL` lines with an instruction to fetch them. **Only titles + URLs are sent, never content**; fetch with the invoking user's token and only if that user is authorized [GUIDE].

## 6. Authenticating Jira → remote (FIT)
JWT in `Authorization: Bearer`. Verify on every request [REMOTE]:
- JWKS `https://forge.cdn.prod.atlassian-dev.net/.well-known/jwks.json`, `iss = forge/invocation-token`, `aud = ari:cloud:ecosystem::app/<your app uuid>` (compare to a trusted config value, not the token). Example FIT lifetime is 25 s.
- Useful claims: `app.apiBaseUrl` (`https://api.atlassian.com/ex/jira/<cloudId>`), `app.installationId`, `app.environment.type` (`DEVELOPMENT|STAGING|PRODUCTION`), `context.cloudId`, `principal` (invoker account id; [STARTER] notes `sub` is absent).
- Never log OAuth tokens; treat them as opaque.
- No way to add custom headers/API keys per request from the manifest (open community question, unanswered: community.atlassian.com/forums/discussion/3317252). Use the FIT as your auth.

## 7. Remote → Jira
Use forwarded tokens with `fit.app.apiBaseUrl` (not the site URL) [APIS]:
- `x-forge-oauth-user`: acts as invoking user; sent on message + task requests. Use for reading context (prevents privilege escalation).
- `x-forge-oauth-system`: acts as the app's bot user; all requests. Use for writes attributed to the app.
- Max TTL 4 h, cached by Forge, valid ≥ ~2 h on delivery; cacheable until `exp`. No refresh endpoint — a new token only arrives with the next Jira request. Scopes limited to manifest `permissions.scopes`; scope change = redeploy + `forge install --upgrade`.
- [STARTER] `demo-jira` shows read / comment / @mention-back / transition via `POST {apiBaseUrl}/rest/api/3/issue/{id}/comment|transitions` with the user token (ADF body, `{type:"mention",attrs:{id:<principal>}}`).
- Web triggers are NOT needed for callbacks.

## 8. Where results appear
- Status messages and the final `TASK_STATE_COMPLETED` message show in the work item's Agents / Agent sessions section and Rovo chat. **Private to the invoking user**; not auto-copied to the work item [GUIDE]. Others only see that an agent was triggered; the user can "Draft comment" to share [SUPPORT].
- For a visible, durable result (judges/demo), the remote must itself post a comment / update fields via REST.
- `TASK_STATE_INPUT_REQUIRED` → user sees "Refine in Chat"; Jira stops polling until reply.

## 9. Limits and timeouts
| Item | Value | Source |
|---|---|---|
| Sync request (`streaming:false`) | 55 s | [REF][LIMITS] |
| SSE stream | 900 s, Jira auto-reconnects | [REF] |
| Whole interaction | chat 30 min; work item 60 min | [REF] |
| Open request with no completion | ~125 s cutoff observed | [STARTER] comment; UNVERIFIED officially |
| Payload | 5 MB | [LIMITS] |
| Follow-on workflow transition window | 5 h (open beta, Standard+) | support.atlassian.com/jira-cloud-administration/docs/configure-advanced-agent-workflow-controls/ |
| Polling cadence | undocumented | UNVERIFIED |
Pattern: answer `SendMessage` immediately with `TASK_STATE_WORKING`, do work in background, serve result from `GetTask`.

## 10. Deploy / distribution
- `forge deploy --approve SYSTEM_USER_CHANGE_RULE` on first deploy (app system user stops being @-mentionable; the connector user is instead). Needs CLI ≥ 13.3; current `@forge/cli` 16.0.0 (≤ 13.2.0 deprecated).
- **Non-production gotcha**: if the invoking user is not an app contributor, invocation fails with "I couldn't finish working because of a technical problem on my end" [REF]. Judges are not contributors → **deploy to production**.
- Codegeist requires an installation link [CG rules]: `forge deploy -e production` → Developer console → Distribution → **Sharing** → copy link.
- Adding/changing `remotes.baseUrl`, endpoints or scopes = **major version** (admin re-consent, `forge install --upgrade`) [REMOTES][ENDPOINT]. Quick-tunnel URLs change every run, so production needs a stable hostname.
- Dev/staging environments get TTL cleanup from Feb 1 2027 (90/180 days); production unaffected (changelog Dec 1 2026).
- Agents in Jira consume Rovo credits; allowances apply from Dec 3 2026 [SUPPORT]. Whether remote agents are metered the same, and whether a per-agent "Surfaces → Work item" toggle applies: UNVERIFIED.

## 11. Minimal remote (polling mode; UNTESTED sketch built from the doc schemas)
```js
// node >=20; npm i jose@6   (jose 6.2.19)
import http from 'node:http';
import { createRemoteJWKSet, jwtVerify } from 'jose';
const JWKS = createRemoteJWKSet(new URL('https://forge.cdn.prod.atlassian-dev.net/.well-known/jwks.json'));
const AUD = `ari:cloud:ecosystem::app/${process.env.FORGE_APP_ID}`;
const tasks = new Map();                       // durable store in production
const view = t => ({ id: t.id, contextId: t.contextId, status: { state: t.state,
  timestamp: new Date().toISOString(),
  message: { role: 'ROLE_AGENT', parts: [{ text: t.text }], messageId: crypto.randomUUID(),
             taskId: t.id, contextId: t.contextId } } });
http.createServer(async (req, res) => {
  const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (req.method !== 'POST' || req.url !== '/a2a/json-rpc') return send(404, {});
  let fit;
  try { ({ payload: fit } = await jwtVerify((req.headers.authorization ?? '').replace(/^Bearer /, ''),
        JWKS, { audience: AUD, issuer: 'forge/invocation-token' })); } catch { return send(401, {}); }
  let raw = ''; for await (const c of req) raw += c;
  const { id, method, params } = JSON.parse(raw);
  const ok = result => send(200, { jsonrpc: '2.0', id, result });
  const err = (code, message) => send(200, { jsonrpc: '2.0', id, error: { code, message } });
  if (method === 'SendMessage') {
    const m = params.message;
    const data = m.parts.find(p => p.data)?.data;          // undefined for chat
    const t = { id: crypto.randomUUID(), contextId: m.contextId ?? crypto.randomUUID(),
                state: 'TASK_STATE_WORKING', text: 'Working on it...' };
    tasks.set(t.id, t);
    work(t, m, data, fit.app.apiBaseUrl, req.headers['x-forge-oauth-user'], req.headers['x-forge-oauth-system']);
    return ok({ task: view(t) });
  }
  const t = tasks.get(params?.id);
  if (method === 'GetTask') return t ? ok(view(t)) : err(-32001, 'Task not found');
  if (method === 'CancelTask') { if (!t) return err(-32001, 'Task not found');
    t.state = 'TASK_STATE_CANCELED'; t.text = 'Canceled.'; return ok(view(t)); }
  return err(-32601, 'Method not found');
}).listen(process.env.PORT ?? 3000);
async function work(t, m, data, api, userTok, sysTok) {   // not awaited
  try { /* LLM call; read with userTok; write with sysTok, e.g.
    fetch(`${api}/rest/api/3/issue/${data.issue.id}/comment`, { method:'POST',
      headers:{ Authorization:`Bearer ${sysTok}`, 'content-type':'application/json' },
      body: JSON.stringify({ body:{ type:'doc', version:1, content:[{ type:'paragraph',
        content:[{ type:'text', text:'...' }] }] } }) })  -- needs write:jira-work */
    if (t.state === 'TASK_STATE_WORKING') { t.state = 'TASK_STATE_COMPLETED'; t.text = '## Done\n...'; }
  } catch (e) { t.state = 'TASK_STATE_FAILED'; t.text = 'Failed: ' + e.message; }
}
```
SDK route ([STARTER]): `@a2a-js/sdk` 1.3.0 (node ≥ 20; peer express ^4.21.2 || ^5.1.0): `DefaultRequestHandler`, `InMemoryTaskStore` from `@a2a-js/sdk/server`; `jsonRpcHandler` from `@a2a-js/sdk/server/express`; express 5.3.0. FIT middleware `@forge-ahead/remote` is **GitHub-only** (`github:ibuchanan/forge-ahead-remote`), not on npm.

## 12. Can the "remote" be a thin relay / Forge-hosted?
- The module itself runs no Forge code; `endpoint` must target a `remote` (external URL) or a `service` (Forge Containers, Preview) [ENDPOINT]. Whether agentConnector accepts a `service` endpoint: UNVERIFIED.
- Pointing `baseUrl` at a Forge web trigger URL (`https://<installation-id>.webtrigger.atlassian.app/public/<token>`, `urlFormat: v2`): UNVERIFIED and awkward — URL is per-installation (single site only, known only after install, baseUrl change = major version), no SSE, 55 s limit, URL is unauthenticated. [STARTER] states the supported topology is direct Forge-to-remote with no relay.
- An external relay forwarding to a web trigger is possible in principle but buys nothing for Jira access (the remote already gets Jira tokens); polling mode only.
- Recommendation: one small HTTP service + durable task store.

## 13. Hosting (non-Atlassian facts: verify before relying)
- Dev: Cloudflare Quick Tunnel (`cloudflared tunnel --url http://localhost:3000`) as in [STARTER]; uninstall before stopping.
- Cloudflare Workers Free: 100,000 req/day, 10 ms CPU/request, 50 subrequests, no wall-time limit while client connected (developers.cloudflare.com/workers/platform/limits/). Needs KV/Durable Objects for tasks (no shared memory); JWT verify within 10 ms CPU: UNVERIFIED.
- Container hosts (Cloud Run, Fly.io, Render): pricing/free tiers UNVERIFIED. Cold starts must stay under 55 s; in-memory task maps are lost on restart, breaking `GetTask`.

## 14. Gotcha checklist
1. Always return a task from `SendMessage` fast; removing the initial working event made Jira show a generic technical error ([STARTER] compatibility doc).
2. Agent memory must be per user per context; never share state across users/tenants [GUIDE].
3. Unconfigured tenant/user → respond `TASK_STATE_AUTH_REQUIRED` with instructions.
4. Trigger agent workflow rule reported as Jira Software spaces only (JSDCLOUD-19015; may be outdated).
