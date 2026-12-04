# 03 — Rovo in Forge: `rovo:agent`, `action`, `rovo:skill`, `rovo:mcp`

Verified 2 Dec 2026 against live docs, the Forge changelog, npm, and by running the CLI's own validator locally. "DOCS" = developer.atlassian.com/platform/forge. Anything not confirmed is marked **UNVERIFIED**.

## 0. Toolchain (checked with `npm view`)

| Package | Version | Note |
|---|---|---|
| `@forge/cli` | 16.0.0 (23 Nov 2026) | pins `@forge/manifest` 13.9.1. CLI <=13.2.0 is deprecated (changelog CHANGE-3596). `rovo:mcp` needs >=13.3.0 |
| `@forge/api` | 8.5.1 | `import api, { route } from '@forge/api'` |
| `@forge/bridge` | 7.4.0 | `import { rovo } from '@forge/bridge'` |
| `@modelcontextprotocol/inspector` | 2.17.0 | not mentioned in Atlassian docs |

- **Node gotcha (hit on this machine):** CLI 16.0.0 `engines` = `^22.23.4 || ^24.22.1 || >=26.12.1`. This Mac has Node 26.8.2, and `forge` exits with "Unsupported Node.js version". Install Node 24.22.1+ (24.23.0 worked) or 26.12.1+.
- CLI 16 runs non-interactive by default under coding agents; first run needs `forge settings set usage-analytics <true|false>`. `forge lint` needs `forge login` (or `FORGE_EMAIL`/`FORGE_API_TOKEN`).

## 1. Status

| Module | Status | Source |
|---|---|---|
| `rovo:agent` | GA (no label) | DOCS/manifest-reference/modules/rovo-agent/ |
| `action` | GA (no label) | DOCS/manifest-reference/modules/rovo-action/ |
| `rovo:skill` | **Preview** (page updated 24 Nov 2026); deployable to development, staging and production. No enable step | DOCS/manifest-reference/modules/rovo-skill/ |
| `rovo:mcp` | **Preview**; external-client connection also Preview | DOCS/manifest-reference/modules/rovo-mcp/ |

Preview = fully supported, breaking changes with a minimum 1-month notice (DOCS/whats-coming/#forge-preview). No extra scopes are needed for any Rovo module; declare only the scopes your action code uses. Rovo must be active on the site.

## 2. One manifest, one action shared by agent + skill + MCP

This exact manifest (without `app.rovo`) passed `validate()` from `@forge/manifest` 13.9.1, the validator inside CLI 16.0.0.

```yaml
modules:
  rovo:agent:
    - key: case-agent
      name: Case Agent                 # <= 30 chars
      description: Explains case decisions      # <= 255 chars
      prompt: resource:agent-res;agent-prompt.txt   # or inline string
      conversationStarters:            # each <= 85 chars
        - Why was this request declined?
      actions: [get-case]
      skills: [case-reviewer]          # rovo:skill keys (Preview)
  rovo:skill:
    - key: case-reviewer
      source:
        dir: skills/case-reviewer      # must contain SKILL.md
      dependencies:
        tools: [get-case]              # action keys, same app only
  rovo:mcp:                            # max ONE rovo:mcp module per app
    - key: case-mcp
      name: Case MCP                   # <= 30 chars
      tools: [get-case]                # 1-50 unique action keys, each key < 64 chars
  action:
    - key: get-case
      name: Get case
      function: get-case-fn
      actionVerb: GET                  # GET | CREATE | UPDATE | DELETE | TRIGGER
      description: Fetch a case summary by Jira issue key.   # <= 255 chars
      inputs:
        issueKey:
          title: Issue key
          type: string                 # string | integer | number | boolean only
          required: true
          description: Jira issue key, e.g. PROJ-123
  function:
    - key: get-case-fn
      handler: index.getCase
resources:
  - key: agent-res
    path: prompts
permissions:
  scopes: [read:jira-work]
app:
  id: ari:cloud:ecosystem::app/<uuid>
  runtime:
    name: nodejs24.x
```

`rovo:mcp` accepts only `key`, `name`, `tools` (no `description`). Length limits above come from `manifest-schema.json` in `@forge/manifest` 13.9.1 and match the docs where the docs state them.

## 3. `rovo:agent`

- Keys: `key`, `name`, `prompt` (required); `description`, `icon`, `conversationStarters`, `actions`, `skills`, `followUpPrompt` (optional). DOCS/manifest-reference/modules/rovo-agent/
- `prompt` must be a string. Resource form is `resource:<resourceKey>;<relative/path>` (CLI >=10.6.0). Long inline prompts eat the 200 KB manifest limit; aim under 150 KB and share functions between actions (DOCS/manifest-reference/manifest-size-best-practices/).
- Surfaces: Rovo Chat panel (agent selector, Browse Agents, enable), `/ai` in Jira and Confluence editors, Automation rules.
- A Forge agent sees only data in the Atlassian app where the app is installed. For Jira + Confluence, add `app.compatibility` (section 8).
- Open the agent from your UI: `await rovo.open({ type: 'forge', agentName: 'Case Agent', agentKey: 'case-agent', prompt: '...' })`; `await rovo.isEnabled()`. Only agents in the same app. Works in all Jira and Confluence modules. DOCS/apis-reference/ui-api-bridge/rovo/
- Templates: `forge create --template rovo-agent-rovo`; hidden preset `rovo-agent-skill` (CLI 16.0.0 changelog). DOCS/build-a-hello-world-rovo-agent/
- A Forge `rovo:agent` cannot be assigned work items; only `rovo:agentConnector` documents assignment (community 103995, not staff-confirmed).

## 4. `action`

DOCS/manifest-reference/modules/rovo-action/

- Docs list `key`, `name`, `function` (or `endpoint` for Forge Remote), `actionVerb`, `description`, `inputs` as mandatory. The CLI schema only warns on a missing `name` ("will be required when Forge Agents are GA").
- Max **10 inputs** per action (schema `maxProperties: 10`). No array or object input types: pass JSON as a string.
- **Agents invoked by Automation rules will not call CREATE, UPDATE, DELETE or TRIGGER actions.** Only GET.
- An action not referenced by any Rovo module or `automation:actionProvider` triggers a lint warning.
- One action key can be shared by `rovo:agent`, `rovo:skill`, `rovo:mcp` and `automation:actionProvider`.

Handler: plain function `(payload, context)`, not `@forge/resolver`.

```js
import api, { route } from '@forge/api';

export async function getCase(payload, context) {
  // payload = declared inputs + payload.context
  // payload.context = { cloudId, moduleKey, jira?: { issueKey, issueId, projectKey, ... },
  //                     confluence?: { contentId, spaceKey, ... } }
  const issueKey = payload.issueKey ?? payload.context?.jira?.issueKey;
  const accountId = context.principal?.accountId;   // trust this, never an LLM-supplied input
  const res = await api.asUser()
    .requestJira(route`/rest/api/3/issue/${issueKey}?fields=summary,status`);
  if (!res.ok) return `Could not fetch ${issueKey} (status ${res.status}).`;
  const issue = await res.json();
  return { issueKey, summary: issue.fields.summary, status: issue.fields.status.name };
}
```

Return a string or JSON object; the agent turns it into the reply. Inputs are LLM-extracted and can be hallucinated; `payload.context` is deterministic. Context type: DOCS/function-reference/arguments/.

**Limits** (DOCS/limits-invocation/):
- Action function runtime: **55 s** ("web trigger, action and rovo:agentConnector modules").
- Invocation payload 5 MB; the action module "can only handle data up to 5 MB".
- 100 log lines and 100 egress requests per invocation without `timeoutSeconds`.
- Any Rovo-side timeout shorter than 55 s: **UNVERIFIED** (not documented).

## 5. `rovo:skill` (Preview)

DOCS/manifest-reference/modules/rovo-skill/ ; example app: bitbucket.org/atlassian/forge-rovo-skills

- Manifest keys: `key`, `source.dir`, optional `dependencies.tools`. No extra scopes or consent.
- `SKILL.md` follows agentskills.io/specification:

```markdown
---
name: case-reviewer            # must equal the directory name; lowercase, digits, single hyphens
description: Review a case by fetching it with get-case and summarising the decision trail.
allowed-tools: get-case        # space-separated; must match dependencies.tools
---
# Case review
Use `get-case` to fetch the case, then ...
```

- Allowed frontmatter: `name`, `description` (1-1,024 chars; under 50 warns), `compatibility`, `metadata`, `license`, `allowed-tools`. Unknown fields fail lint. Body max 500 lines (warning) and should mention every tool. Optional `references/` files. Directory max 100 MB.
- `name`: docs say 1-55 chars (enforced from 5 Jan 2027); CLI 16.0.0 still checks 64.
- **How agents invoke it:** only a Forge `rovo:agent` in the same app that lists the skill key under `skills`. The agent picks the skill from its `description`; explicit invocation by name is not supported. No skill-to-skill dependencies, no executable scripts.
- Skills are not yet offered in Rovo Chat or to other agents; the changelog says adding `app.rovo` makes them "eligible to appear in Rovo Chat as support becomes available" (CHANGE-3601).

## 6. `rovo:mcp` (Preview)

DOCS/manifest-reference/modules/rovo-mcp/ ; tutorials DOCS/build-a-hello-world-rovo-mcp/ and DOCS/read-jira-issues-with-a-rovo-mcp-tool/

- There is no separate tool definition: each tool is an `action` (name, description, inputs). Scaffold with `forge module add` → Rovo → `rovo:mcp`.
- **Inside Atlassian:** tools are offered to *custom agents in Rovo Studio*, not to default Rovo chat. If Jira and Confluence run different app versions, tools come from the latest.
- **External clients:** endpoint `https://mcp.atlassian.com/forge/<appId>` (UUID from `app.id`).
  - Off by default. An org or site admin enables it per installation: Atlassian Administration → Apps → Sites → site → Connected apps → app → View app details → Tools. support.atlassian.com/organization-administration/docs/configure-tools-for-an-external-mcp-server/
  - Client: `claude mcp add --transport http <name> https://mcp.atlassian.com/forge/<appId>`, then `/mcp`. OAuth 2.1 consent screen; user picks a site where the app is installed and exposure is enabled.
  - MCP calls consume Rovo credits from the org pool (same support page).
- **Auth model:** tool calls run "subject to the invoking user's own permissions". `api.asUser()` is the documented safe default in Rovo. For external clients the tutorial warns `asUser()` "can fail when invoked remotely" unless the user already has a consent entry for the app, and says to use `asApp()` until fixed. With `asApp()` you must check the user's permission yourself.

## 7. `app.rovo` — required from 5 Jan 2027

DOCS/manifest-reference/#rovo ; changelog CHANGE-3601 (27 Nov 2026)

```yaml
app:
  rovo:
    tag: acme                  # required, <= 8 chars; prefixed to skill names as <tag>-<skill-name>
    description: Categorise and auto-triage Jira tickets   # required, <= 100 chars
    keywords:                  # required; combined length of all keywords <= 50 chars
      - triage
      - ticket-analysis
```

Required when the manifest has `rovo:skill` or `rovo:mcp`. From 5 Jan 2027, deployments without it are blocked, and skill names must be 55 chars or fewer. MCP tools may be grouped under a discovery tool named like `discover_acme_triage_ticket_analysis`.

**Gotcha, verified locally:** `@forge/manifest` 13.9.1 (inside CLI 16.0.0) and 13.10.0-next.3 have no `rovo` key under `app`, and `app` disallows unknown keys. Validating the manifest above with the block added returned `app should NOT have additional property 'rovo'`. Atlassian's own skill example and both MCP tutorials omit `app.rovo`.
- 47 public Codegeist manifests include the block and some READMEs claim a clean lint on 16.0.0. That contradicts the validator result. **UNVERIFIED** which is right; I could not run `forge lint` or `forge deploy` (no login).
- Plan: add the block, run `forge lint`. If it errors, check for a CLI newer than 16.0.0. `forge deploy --no-verify` skips local checks (flag exists); whether the server then accepts `app.rovo` is **UNVERIFIED**. Deploys before 5 Jan 2027 work without the block.

## 8. Known bugs (community.developer.atlassian.com/t/<id>)

1. **Consent loop (104088, staff-confirmed 19 Nov 2026).** App with both Jira and Confluence scopes: every external `asUser()` tool call returns `MCP_UNAUTHENTICATED: User consent required`; accepting never persists. Staff workaround: put the same actions on a `rovo:agent` and invoke each once in Rovo chat as that user; external calls then work. No fix announced.
2. **"Not allowed to expose its tools" (103670, staff-confirmed 5 Nov 2026).** App installed on Jira and connected to Confluence: enabling tools shows Enabled but the endpoint refuses. Working order: install Jira only → enable tools → then connect Confluence. Fix "rolling out"; completion not confirmed.
3. **Empty storage over MCP (104127).** With the app in both products and no `app.compatibility`, MCP calls ran in the Confluence installation and saw no KVS data from Jira. Fix confirmed by the reporter:
   ```yaml
   app:
     compatibility:
       jira: { required: true }
       confluence: { required: false }
   ```
   Costs: deploy is refused while a Confluence install exists in that environment; multi-app compatible apps can only be listed on Marketplace as paid; cannot be reverted while installed (DOCS/app-compatibility/).
4. **Automation caches action definitions (104302, not staff-confirmed).** Changed action inputs or config appeared in Jira Automation only after a major version plus `forge install --upgrade`.
5. **Studio tool selection may be app-wide (101854, July 2026, unanswered).** Adding one tool reportedly let the Studio agent call every action in the app.

## 9. Testing

- **Agent:** `forge deploy && forge install` → Chat → agent selector → Browse Agents → enable → chat. Check `forge logs` or developer console → Logs.
- **MCP in Rovo:** Ask Rovo → agent selector → Create agent → skip to manual → Tools → Add tools → Connected apps → pick app and tools → Publish → chat with that agent.
- **MCP external:** enable tools as admin, add the endpoint in Claude Code, `/mcp`, approve, call a tool. Run each action once through the Forge agent first (bug 1).
- **MCP Inspector:** `npx @modelcontextprotocol/inspector`, Streamable HTTP, same URL. **UNVERIFIED** against the Forge endpoint; a report in 104088 shows the official MCP Python SDK connecting with OAuth 2.1 and listing tools.
- After any scope change: `forge deploy`, then `forge install` again (tutorial wording).

## 10. Other UNVERIFIED items

- Tool names as seen by external MCP clients (action `key` vs `name`), and whether `tag` prefixes them today.
- Limits on prompt length or number of actions per agent.
- Whether bugs 1 and 2 are fixed as of today.
