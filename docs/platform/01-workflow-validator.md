# 01 - Jira workflow rules in Forge (validator / condition / post function)

Verified 2026-12-02 against live docs + the Jira REST v3 OpenAPI spec. `UNVERIFIED` = not confirmed by a primary source. "3P" = corroborated only by public third-party code, test on a dev site.

Sources (short names used below):
- [VAL] https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-workflow-validator/ (updated Dec 1 2026)
- [COND] https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-workflow-condition/
- [PF] https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-workflow-post-function/
- [TUT] https://developer.atlassian.com/platform/forge/check-jira-issues-assigned-using-workflow-validator/
- [API] https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-workflows/ (spec: https://developer.atlassian.com/cloud/jira/platform/swagger-v3.v3.json)
- [EXPR] https://developer.atlassian.com/cloud/jira/platform/jira-expressions/#restrictions
- [LIM] https://developer.atlassian.com/platform/forge/limits-invocation/
- [EVT] https://developer.atlassian.com/platform/forge/events-reference/jira/#workflow-events

## 1. Status and packages

- All three modules are **Preview** ("deemed stable", usable in production, no flag or EAP sign-up needed). [VAL][COND][PF]
- npm (checked today): `@forge/cli` 16.0.0, `@forge/api` 8.5.1, `@forge/bridge` 7.4.0, `@forge/jira-bridge` 1.3.0 (`workflowRules.onConfigure`), `@forge/events` 3.0.11, `@forge/resolver` 2.0.2, `@forge/react` 12.6.0.
- Runtime: `nodejs24.x` is the recommended runtime. https://developer.atlassian.com/platform/forge/manifest-reference/
- CLI template with config UI + failed-expression trigger: `jira-workflow-validator-custom-ui`. [TUT]

## 2. Validator: two flavours (exactly one of `function` / `expression`)

### 2a. Function ("lambda") validator - use when you need storage, REST or external calls

```yaml
modules:
  jira:workflowValidator:
    - key: gate-validator            # regex ^[a-zA-Z0-9_-]+$
      name: Gate validator           # shown in the workflow editor
      description: Blocks the transition until checks pass.
      function: validate
      projectTypes: ['company-managed', 'team-managed']   # default is company-managed only
  function:
    - key: validate
      handler: index.validate
permissions:
  scopes:
    - read:jira-work               # REQUIRED for modifiedFields to be attached
    - manage:jira-configuration    # workflow REST APIs, failed-expression event
```

```js
// src/index.js
import api, { route } from '@forge/api';
export const validate = async (args) => {
  // args = { issue:{id,key}, configuration?, context:{cloudId}, user:{accountId},
  //          transition:{from?:{id}, to:{id}}, modifiedFields:{...} }
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${args.issue.key}?fields=assignee`);
  const issue = await res.json();
  return { result: !!issue.fields.assignee, errorMessage: 'Assign the work item first.' };
};
```

Payload facts [VAL]:
- `transition.from` / `transition.to` hold **status IDs only** (no transition id or name). `from` is omitted on the create transition.
- `configuration` is present only if a config was saved; create/edit config UI for function validators works **only in the new workflow editor** (fix for ECO-957, https://jira.atlassian.com/browse/ECO-957).
- `modifiedFields`: values changed on the transition screen, REST v3 "Get issue" format; unchanged fields absent; emptied arrays = `null`; user fields = `{accountId}` only. Supported: Affects/Fix Version, Component, Description (ADF), Assignee, Resolution, Priority, Work Type, Labels, Linked Issues, Comment, Team, Sprint, Parent, text/textarea, user pickers, date/datetime, select types, checkboxes, radio, URL, float, all Forge custom fields.
- The stored issue fetched via REST is the **pre-transition** state; use `modifiedFields` for screen input.
- `api.asUser()` works only under offline user impersonation rules. [TUT]
- Return `{ result: boolean, errorMessage?: string }`; `errorMessage` ignored when `result` is true.

### 2b. Jira expression validator - no function invocation, sees transition-screen changes

```yaml
modules:
  jira:workflowValidator:
    - key: assigned-validator
      name: Work item is assigned
      description: Allows the transition only when someone is assigned.
      expression: issue.assignee != null
      errorMessage: "Assign the task and try again."   # string | i18n | { expression: "..." }
```

- Passes **only** if the expression returns `true`. Errors, non-boolean results, or an uninstalled app = `false` (fails closed). On evaluation errors `avi:jira:failed:expression` is sent (needs `manage:jira-configuration`). [VAL][EVT]
- Expression returning a **string** = that string is shown as the error message (dynamic messages without a function).
- Context variables: `user`, `issue` (with screen changes), `originalIssue` (not on create), `project`, `transition`, `workflow`, `config`; in JSM also `customerRequest`, `serviceDesk`.
- Optional Custom UI config (`create` / `edit` / `view: { resource }`; UI Kit not supported). Save with `workflowRules.onConfigure(() => JSON.stringify(cfg))` from `@forge/jira-bridge`; read via `view.getContext()` -> `extension.validatorConfig`. Returning `{ "expression": "..." }` in the config overrides the manifest expression. Config limit 32 KB in the new editor. `configurationDescription: { expression }` gives a dynamic summary line. `extension.isNewEditor`, `workflowId`, `scopedProjectId`, `transitionContext` are available in the new editor. [VAL] https://developer.atlassian.com/platform/forge/apis-reference/jira-api-bridge/workflowRules/

## 3. Condition and post function

- `jira:workflowCondition`: **expression only** (no `function`). Hides the transition when false. Extra context var `groupOperator`; `evaluateAgainstOriginalIssue: true` ignores screen values; config at `extension.conditionConfig`. Fails closed like validators. [COND]
- `jira:workflowPostFunction`: `function` or `endpoint` (Forge Remote). Runs **after** the transition, cannot block it; order among several post functions is not guaranteed. Scopes `read:jira-work` + `manage:jira-configuration`. Payload: `issue`, `transition` (with `executionId`), `workflow`, `atlassianId`, `changelog`, `comment`, `configuration`, `context`, `retryContext`, `postFunction`. Retry by returning `InvocationError` from `@forge/events`. Config max 100 kB (`extension.postFunctionConfig`). Known issue FRGE-709: restricted-visibility transition comments cannot be fetched. [PF][EVT]

## 4. Error display, project types, JSM

- Blocked transition: issue stays in the source status, post functions do not run, the validator's message is shown. "The location of the error depends on how you transition the issue" (issue view vs board). [VAL][TUT]
- Via REST `POST /rest/api/3/issue/{key}/transitions` a blocked transition returns **400** with the message, 204 when allowed (3P: github.com/vsolano9/asset-gate AGENTS.md). Handy for automated tests.
- Company-managed is the default. Team-managed needs `projectTypes` to include `'team-managed'`. [VAL]
- JSM: expressions get `customerRequest` / `serviceDesk`, so agent-side transitions are supported. Function validators **fail for portal customers / unlicensed users** on the create transition (community report Sep 2025: https://community.developer.atlassian.com/t/94954); workflow modules are not in the unlicensed-access module list (https://developer.atlassian.com/platform/forge/access-to-forge-apps-for-unlicensed-jsm-users/). Whether expression validators work for portal customers: UNVERIFIED.

## 5. Limits

- Function runtime: 25 s for standard invocations; no validator-specific number is documented. Memory 512 MB default (max 1,024 via `runtime.memoryMB`), invocation payload 5 MB, 100 egress requests per invocation. [LIM]
- What Jira does when a validator function throws or times out (block vs allow): **UNVERIFIED**. Wrap the handler in try/catch and return an explicit `{result, errorMessage}`; keep it fast because the user waits on it.
- Jira expressions [EXPR]: max **10 expensive operations** (loading comments, entity properties, custom fields...), unbounded collections constant-cost only for the first **1,000** items, **50,000 steps**, expression size **10,000 characters**. No network access from expressions. Check cost with `POST /rest/api/3/expression/analyse?check=complexity`; test with `POST /rest/api/3/expression/evaluate` (`/expression/eval` is being removed).

## 6. CRUCIAL: attaching the rule programmatically

Official rule format (from the description of `GET /rest/api/3/workflows/capabilities`) [API]:

```json
{ "ruleKey": "forge:expression-validator",
  "parameters": {
    "key": "ari:cloud:ecosystem::extension/{appId}/{environmentId}/static/{moduleKey}",
    "config": "{\"searchString\":\"x\"}", "id": "<rule uuid>", "disabled": "false", "tag": "" } }
```

- Rule keys: validator `forge:expression-validator`, condition `forge:expression-condition`, post function `forge:workflow-post-function`.
- **Function validators also use `forge:expression-validator`** (3P: two public Codegeist repos; the official docs list only this validator key).
- `parameters.key` is **environment specific** (development / staging / production have different `environmentId`). Never hardcode. Either read it from `capabilities.forgeRules[].id`, or build it with `getAppContext()` from `@forge/api` (`appAri.appId`, `environmentAri.environmentId`). https://developer.atlassian.com/platform/forge/runtime-reference/app-context-api/
- All parameter values are strings. Omit `id` for a new rule (3P: works).
- Auth: OAuth scope `manage:jira-configuration` (granular beta: `read:workflow:jira`, `write:workflow:jira`). Permission: *Administer Jira* for global workflows, *Administer projects* for project-scoped ones. `api.asApp()` works (3P; app-credential use confirmed fixed in https://jira.atlassian.com/browse/JRACLOUD-82309). `asUser()` works only if the current user is an admin.

Working sequence (3P pattern from github.com/zzunkie/sanctions-hold `src/backend/setup.js`, all `asApp()`):

```js
// 1. Discover the rule ARI for this project/issue type
const cap = await jira(route`/rest/api/3/workflows/capabilities?projectId=${projectId}&issueTypeId=${issueTypeId}`);
const rule = cap.forgeRules.find(r => r.id.endsWith('/static/gate-validator')); // {id, ruleKey, ruleType, name}
// 2. Read the workflow (returns statuses[] + workflows[] with id, version{id,versionNumber}, transitions[])
const read = await jira(route`/rest/api/3/workflows`, 'POST',
  { projectAndIssueTypes: [{ projectId, issueTypeId }] });
const wf = read.workflows[0];
// 3. Add the validator to the target transition and send the WHOLE workflow back
const transitions = wf.transitions.map(t => t.name !== 'Done' ? t : { ...t, validators: [...(t.validators || []),
  { ruleKey: 'forge:expression-validator', parameters: { key: rule.id, config: '{}', disabled: 'false', tag: '' } }] });
const body = {
  statuses: read.statuses.map(({ id, name, statusCategory, statusReference, description }) =>
    ({ id, name, statusCategory, statusReference, description })),
  workflows: [{ id: wf.id, version: wf.version, description: wf.description || '',
    startPointLayout: wf.startPointLayout, statuses: wf.statuses, transitions }] };
// 4. Validate, then update; retry on 409
await jira(route`/rest/api/3/workflows/update/validation`, 'POST', { payload: body }); // -> { errors: [] }
await jira(route`/rest/api/3/workflows/update`, 'POST', body);
```

Gotchas:
- `/workflows/update` is a **full replace** of statuses + transitions, with optimistic locking on `version`; always read immediately before writing. No draft: changes are live at once.
- **409** = "another workflow configuration update task is ongoing"; retry with backoff. An unanswered Apr 2026 thread reports persistent "Other workflow updates are in progress" plus "Invalid Request Payload" when read-only fields are echoed back: https://community.developer.atlassian.com/t/100057. Strip status objects down to the five fields above.
- `PUT /rest/api/3/workflow/rule/config` only edits config / disables rules that **already exist**; it cannot add one (https://jira.atlassian.com/browse/ECO-911). `GET` on it lists only the calling app's rules. The `draft` parameter was removed Nov 2 2026 (now HTTP 400). `PUT .../rule/config/delete` is Connect-only; remove a Forge rule by updating the workflow without it.
- A new Forge rule appears in `capabilities.forgeRules` only for project types listed in `projectTypes`.

## 7. Creating statuses, workflow, scheme, project via REST [API]

Simplest demo path (3P-proven): create a company-managed project from a template (it gets its own workflow and scheme), then patch that workflow as in section 6.

```
POST /rest/api/3/project   { key, name, projectTypeKey:'business'|'software'|'service_desk',
                             projectTemplateKey:'com.pyxis.greenhopper.jira:gh-simplified-kanban-classic',
                             leadAccountId }          # scope manage:jira-project (3P manifest)
```

From scratch:
1. `POST /rest/api/3/workflows/create` - one call creates statuses and workflows:
   `{ scope:{type:'GLOBAL'}, statuses:[{name, statusCategory:'TODO'|'IN_PROGRESS'|'DONE', statusReference:'<uuid>', description:''}], workflows:[{ name, description:'', statuses:[{statusReference, layout:{x,y}, properties:{}}], transitions:[{id:'1', name:'Create', type:'INITIAL', toStatusReference, links:[], actions:[], triggers:[], validators:[], properties:{}}, {id:'31', name:'Done', type:'DIRECTED', toStatusReference, links:[{fromStatusReference, fromPort:0, toPort:1}], validators:[<forge rule>], ...}] }] }`
   Transition `type`: `INITIAL` | `GLOBAL` | `DIRECTED`. Conditions go in `conditions: { operation:'ALL'|'ANY', conditions:[rule] }`, post functions in `actions`. Reuse an existing status by passing its `id`. `scope.type:'PROJECT'` + `project.id` for team-managed (status references must be UUIDs). Dry run: `POST /workflows/create/validation` with `{ payload, validationOptions:{levels:['ERROR','WARNING']} }`.
2. Standalone statuses (optional): `POST /rest/api/3/statuses` `{ scope:{type:'GLOBAL'}, statuses:[{name, statusCategory}] }`; lookup `GET /rest/api/3/statuses/search?searchString=`.
3. `POST /rest/api/3/workflowscheme` `{ name, description, defaultWorkflow:'<workflow NAME>', issueTypeMappings:{ '<issueTypeId>':'<workflow NAME>' } }` -> 201 with numeric `id`. Requires *Administer Jira*.
4. Attach to a project: `POST /rest/api/3/project` with `workflowScheme: <id>` (cannot be combined with `projectTemplateKey`), or `PUT /rest/api/3/workflowscheme/project` `{ projectId, workflowSchemeId }` - **only when the project has no issues**, classic projects only. With issues: `POST /rest/api/3/workflowscheme/project/switch` (experimental, async 303 task).

All of the above: scope `manage:jira-configuration`. The old `POST /rest/api/3/workflow` create endpoint is gone from the spec.

## 8. Field note

Other Codegeist 2026 entries already ship function validators with one-click "Apply" setup (Proof of Done: https://community.developer.atlassian.com/t/103993; sanctions-hold; asset-gate). Programmatic attach is proven feasible, and is also not a differentiator by itself.
