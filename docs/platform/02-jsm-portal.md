# 02 — JSM portal Forge modules, customer context, servicedeskapi (verified 2026-12-02)

Legend: **[V]** verified in official docs/API today · **[C]** community/staff thread only · **UNVERIFIED** = not confirmed, test before relying on it.
Doc root: `https://developer.atlassian.com` (abbreviated `DAC` below).

## 1. Packages (npm, checked today)

| Package | Version | Use |
|---|---|---|
| `@forge/cli` | 16.0.0 (engines: Node `^22.23.4 \|\| ^24.22.1 \|\| >=26.12.1`) | CLI |
| `@forge/api` | 8.5.1 | `import api, { route } from '@forge/api'` |
| `@forge/bridge` | 7.4.0 | `invoke, requestJira, view` |
| `@forge/react` | 12.6.0 | UI Kit (`render: native`) |
| `@forge/resolver` | 2.0.2 | `import Resolver from '@forge/resolver'` |
| `@forge/events` 3.0.11, `@forge/kvs` 2.1.3, `@forge/object-store` 3.1.1 | | async queue / storage |

GOTCHA: this machine has Node v26.8.2, which is **outside** the CLI 16 engine range. Use Node 22 or 24 LTS.
Runtime: `app.runtime.name: nodejs24.x` (recommended) or `nodejs22.x`; `memoryMB` 128–1024, default 512 (DAC/platform/forge/manifest-reference/). The official JSM sample still says `sandbox` — do not copy that.

## 2. All `jiraServiceManagement:*` modules [V]

Index: DAC/platform/forge/manifest-reference/modules/index-jsm/ · each page is `.../modules/jira-service-management-<kebab-name>/`. All are GA (no Preview banner) and all support both UI Kit and Custom UI. `portalRequestDetail`, `portalHeader` and `portalRequestViewAction` can also be registered as Dynamic Modules (GA Oct 2026); the other pages do not say so.

| Module | Where | `unlicensedAccess` allowed | Extra props | `extension` context |
|---|---|---|---|---|
| `portalRequestDetail` | below Activity on a request | unlicensed, customer | `title` (req), `viewportSize` | `portal.id`, `request.key`, `request.typeId`, `request.property`, `location` |
| `portalRequestDetailPanel` | bottom of request right side panel | unlicensed, customer | `title` (req), `viewportSize` | `portal.id`, `request.key`, `request.typeId` |
| `portalRequestViewAction` | action item on request page, opens modal | unlicensed, customer | `title` (req), `icon` (req) | same as above |
| `portalRequestCreatePropertyPanel` | on the request **create** form | unlicensed, customer, anonymous | `viewportSize` (no title) | `portal.id`, `request.typeId` |
| `portalHeader` / `portalSubheader` / `portalFooter` | top / under title / bottom of portal pages | unlicensed, customer, anonymous | `pages`: `help_center, portal, create_request, view_request, profile, my_requests`; `viewportSize` incl. `xsmall` | `page`, `portal.id`, `request.typeId`, `request.key` (when applicable) |
| `portalProfilePanel` | portal Profile page | unlicensed, customer | `title` (req) | `page` |
| `portalUserMenuAction` | portal user menu, opens modal | unlicensed, customer | `title` (req) | — |
| `queuePage` | agent Queues > Apps; URL `/jira/servicedesk/projects/{projectKey}/queues/apps/{appId}/{envId}` | none | `title` (req), `icon`, `layout` (`native`/`basic`; Custom UI also `blank`) | `project.id`, `project.key` |
| `organizationPanel` | Project settings > Organization | none | `title` (req) | `organization.id`, `project.id`, `project.key` |
| `assetsImportType` | Assets import config modal | none | see its page | — |

Common props: `key`, `resource`, `render: native` (UI Kit), `resolver: { function }` or `{ endpoint }`, `displayConditions`.
Related, not in the `jiraServiceManagement:` namespace: `jira:uiModifications` on the portal request-create form (Preview) and `jira:customField`/`jira:customFieldType` portal view (all three user types). From **15 Dec 2026** UIM on the portal needs `read:servicedesk-request` + `write:servicedesk-request` (DAC/cloud/jira/service-desk/changelog/, 16 Nov 2026). Customer Service Management has separate modules (`.../modules/index-csm/`).
There is **no full-page module for customers**: `queuePage`/`jira:projectPage` reject `unlicensedAccess`; docs say to use header/subheader/footer instead.

### Manifest snippet (customer-facing panel + create-form panel)

```yaml
modules:
  jiraServiceManagement:portalRequestDetail:
    - key: request-detail
      resource: main
      render: native
      resolver:
        function: resolver
      title: Import status
      unlicensedAccess: [customer, unlicensed]     # anonymous is a deploy error here
  jiraServiceManagement:portalRequestCreatePropertyPanel:
    - key: create-panel
      resource: create
      render: native
      resolver:
        function: resolver
      unlicensedAccess: [customer, unlicensed, anonymous]
  jiraServiceManagement:queuePage:
    - key: agent-page
      resource: agent
      render: native
      resolver:
        function: resolver
      title: Imports
  function:
    - key: resolver
      handler: index.handler
resources:
  - key: main
    path: src/frontend/detail.jsx
  - key: create
    path: src/frontend/create.jsx
  - key: agent
    path: src/frontend/agent.jsx
permissions:
  scopes:
    - read:servicedesk-request
    - write:servicedesk-request
    - manage:servicedesk-customer
    - read:jira-work            # attachment content + attachment/issue events
    - write:jira-work
app:
  runtime:
    name: nodejs24.x
```

Scaffold: `forge create --template jira-service-management-queue-page-ui-kit` [V]; other template names follow `jira-service-management-<module>-ui-kit` (pattern seen in the sample's package name, exact list UNVERIFIED — pick from the interactive `forge create` menu).
Official sample: bitbucket.org/atlassian/forge-ui-kit-jsm-recent-requests (calls `requestJira('/rest/servicedeskapi/request')` from the frontend; old package versions).

## 3. Unlicensed / customer access [V]

Source: DAC/platform/forge/access-to-forge-apps-for-unlicensed-users/ (updated 5 Nov 2026).

- Default: modules run **only for licensed users** (agents, admins, collaborators). Portal customers see nothing unless the module lists `unlicensedAccess`.
- Values: `unlicensed` (Atlassian account, no JSM licence on the site), `customer` (JSM customer role, includes portal-only accounts), `anonymous` (not logged in).
- **Distribution status must be "Sharing" or "Sharing within organization"** in the developer console. With "Not sharing", only app contributors can use the app, and portal customers get an "Access required — allow access on your behalf" dialog they cannot complete [V docs + C thread 101231, June 2026]. Do this before any demo.
- Opt-in changes are cached up to ~5 minutes by the host product.
- `forge lint`/`forge deploy` fail on wrong values: `... does not support the following Forge properties - 'unlicensedAccess'` or `Property "unlicensedAccess" in <key> must be an array of one or more of the following values: [...]`.
- `forge tunnel` works for customer and anonymous invocations.
- Jira modules shown in the JSM **agent** view (`jira:issuePanel`, `jira:customField*`) accept `unlicensed`/`anonymous` only.

### Resolver context for a portal customer [V]

DAC/platform/forge/runtime-reference/forge-resolver/

```js
import Resolver from '@forge/resolver';
const resolver = new Resolver();
resolver.define('whoami', ({ payload, context }) => ({
  accountId: context.accountId,       // "Atlassian ID or JSM Customer ID"; anonymous => 'unidentified'
  accountType: context.accountType,   // 'licensed' | 'unlicensed' | 'customer' | 'anonymous'
  cloudId: context.cloudId,
  ext: context.extension,             // { type, portal: {id}, request: {key, typeId, property}, location }
}));
export const handler = resolver.getDefinitions();
```

- Resolver `context` is tamper-proof and safe for authorization; frontend `view.getContext()` / `useProductContext()` is not (DAC/platform/forge/app-context-security/).
- Portal-only customer accountIds look like `qm:<uuid>:<id>` (format taken from the JSM REST examples; that every portal-only ID has this shape is UNVERIFIED).
- `context.license` is the **app's** Marketplace licence (undefined outside paid production apps), not the user's JSM licence. Use `accountType` for user licence state.
- Never key storage by `accountId` for anonymous users (all share `unidentified`).

### What a customer can do [V unless noted]

| Capability | Status |
|---|---|
| Render UI Kit and Custom UI in portal modules | Yes, both |
| `invoke()` resolvers | Yes (the module must list the user type) |
| Backend `api.asApp().requestJira()` | Yes, always. Runs as the app user with broad rights, so filter what you return |
| `asUser()` backend + frontend `requestJira` from `@forge/bridge` | **Customer accounts only**, since 12 Jun 2026 (CHANGE-3278). Not for `anonymous`. Limited to Jira/JSM APIs covered by manifest scopes. Redeploy required |
| Offline `api.asUser(accountId)` (triggers, queues) for portal-only users | Since 27 Jul 2026 (CHANGE-3360). Scope must be declared as a map with `allowImpersonation: true` (DAC/platform/forge/manifest-reference/permissions/) |
| Paste text | `TextArea` (UI Kit) then `invoke`. Front-end invoke request payload max **500 KB**, response 5 MB |
| Upload a file | UI Kit `FilePicker` (**Preview**) gives `{ data, name, size, type }[]`; `FileCard` (Preview). Intended pairing is Forge Object Store (**Preview**, 1 GB objects, adds `objectStore` module = major version). Passing `data` through `invoke` is capped at 500 KB. Whether FilePicker renders for `customer` in portal modules is UNVERIFIED |
| Save data at request creation | `portalRequestCreatePropertyPanel` + `view.submit({ fields: [{key, value}], isValid })`. Stored as an issue property whose key is the app-id UUID; readable in `portalRequestDetail` at `extension.request.property` or `/rest/api/3/issue/{key}/properties/{appUuid}`. Max 32 KB per property (DAC/cloud/jira/platform/jira-entity-properties/) |

Simplest robust CSV path: let the customer attach the file with the **native attachment field** on the request form, then read it in the backend (section 5).

## 4. Seeding JSM by REST from Forge [V for endpoints/scopes]

Path form inside Forge: `route\`/rest/servicedeskapi/...\`` via `requestJira` (DAC/cloud/jira/service-desk/rest/intro/). Experimental methods need header `X-ExperimentalApi: opt-in`, otherwise 412.

| Step | Call | Scope (classic) | Jira permission |
|---|---|---|---|
| Create project | `POST /rest/api/3/project` `{ key, name, projectTypeKey: "service_desk", projectTemplateKey: "com.atlassian.servicedesk:simplified-it-service-management", leadAccountId }` | `manage:jira-configuration` | Administer Jira |
| Find service desk | `GET /rest/servicedeskapi/servicedesk` (`id` = serviceDeskId, not projectId) | `read:servicedesk-request` | — |
| List request types / fields | `GET /servicedesk/{id}/requesttype`, `.../requesttype/{rtId}/field` | `read:servicedesk-request` | — |
| Create request type | `POST /servicedesk/{id}/requesttype` `{ name, description, helpText, issueTypeId }` — **Experimental**; granular scopes only: `read:requesttype:jira-service-management`, `write:requesttype:jira-service-management` | | Service desk admin |
| Create customer | `POST /rest/servicedeskapi/customer` `{ displayName, email }` → 201 with `accountId` | `manage:servicedesk-customer` | **Jira Administrator global** |
| Add to desk | `POST /servicedesk/{id}/customer` `{ accountIds: [...] }` → 204 | `manage:servicedesk-customer` | Service desk admin |
| Raise request | `POST /rest/servicedeskapi/request` `{ serviceDeskId, requestTypeId, requestFieldValues: { summary, description }, raiseOnBehalfOf: "<accountId>" }` | `write:servicedesk-request` | Create-request permission; `raiseOnBehalfOf` not allowed for customer-only callers |

Other template keys: `...:simplified-external-service-desk`, `...:company-managed-general-service-project`, `...:team-managed-general-service-project`, `...:next-gen-it-service-desk` (full list in the Create project description).

Gotchas:
- A request type created by API has **no request type group, so it is hidden on the portal** until an admin adds it to a group in Project settings; no public API for groups (only `GET .../requesttypegroup`). Team-managed projects: create an issue type instead (`POST /rest/api/3/issuetype`). Easiest: use a template's built-in request types.
- "Scopes don't override permissions" (DAC/cloud/jira/service-desk/scopes-for-oauth-2-3LO-and-forge-apps/). Whether the **app user** (`asApp`) holds Jira-admin / service-desk-admin rights for create-project, create-customer, add-customer and `raiseOnBehalfOf` is **UNVERIFIED**; a 2024 thread [C 86927] shows `asApp` creating an organization but getting a permission error adding it to a service desk. Fallback: run seeding with `api.asUser()` from an admin-only page (`queuePage` or `jira:adminPage`), or seed once with a script using an admin API token.
- Customers can raise requests themselves via frontend `requestJira` or backend `asUser()` (no `raiseOnBehalfOf` needed).
- Service desk type (public sign-up / open / closed) decides who can raise requests (REST intro page).

```js
const res = await api.asApp().requestJira(route`/rest/servicedeskapi/request`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
  body: JSON.stringify({ serviceDeskId: '10', requestTypeId: '25',
    requestFieldValues: { summary: 'CSV import', description: 'see attachment' },
    raiseOnBehalfOf: customerAccountId }),
});
```

## 5. Reading a CSV attachment in the backend

Triggers [V] (DAC/platform/forge/events-reference/jira/): `avi:jira:created:attachment` (scope `read:jira-work`) payload `attachment: { id, issueId, fileName, size, mimeType, author.accountId }`; also `avi:jira:created:issue`. JSM-specific events exist only for config entities (`avi:jsm-entity:created|updated|deleted:request-type`, `...:request-type-group`, service desks — DAC/platform/forge/events-reference/jira-service-management/); there is **no "request created" JSM event**, use the Jira issue event.

```yaml
modules:
  trigger:
    - key: on-attachment
      function: onAttachment
      events: [avi:jira:created:attachment]
  function:
    - key: onAttachment
      handler: index.onAttachment
```

```js
import api, { route } from '@forge/api';
export async function onAttachment(event) {
  const { id, fileName, mimeType, size } = event.attachment;
  if (!/\.csv$/i.test(fileName)) return;
  const res = await api.asApp().requestJira(route`/rest/api/3/attachment/content/${id}`);
  if (!res.ok) throw new Error(`download ${res.status}`);
  const csv = Buffer.from(await res.arrayBuffer()).toString('utf8');
}
```

- Endpoints [V]: `GET /rest/api/3/attachment/content/{id}` (`read:jira-work`; supports `Range`; `redirect` query param; may answer 303 to the media host) or JSM `GET /rest/servicedeskapi/request/{key}/attachment` (list; customers see public ones only) and `.../attachment/{attachmentId}` (content, `read:servicedesk-request`).
- `arrayBuffer()` pattern and "no base URL, no auth header, always `route`" are [C] (threads 74508, 93318 with staff reply). That Forge's fetch follows the 303 transparently on the current runtime is **UNVERIFIED**; if you get a 303, retry with `?redirect=false`.
- Frontend `requestJira(...).blob()` has corrupted binaries in the past [C]; download in the backend.
- Upload from backend: `POST /servicedesk/{id}/attachTemporaryFile` (multipart field `file`, header `X-Atlassian-Token: no-check`) then `POST /request/{key}/attachment` `{ temporaryAttachmentIds, public: true }`; or `POST /rest/api/3/issue/{key}/attachments` (`write:jira-work`). Multipart from the Forge runtime is UNVERIFIED.

## 6. Limits [V] (DAC/platform/forge/limits-invocation/)

- Resolver / UI invocation: **25 s**. Functions referenced only by `consumer` or scheduled-trigger modules: default 55 s, up to 900 s via `timeoutSeconds`. Web trigger 55 s. The page does not list product-event triggers separately, so assume 25 s for them.
- Invocation payload 5 MB; front-end invoke request 500 KB, response 5 MB. Memory 512 MB default, 1024 max. `/tmp` 512 MB.
- Rate: 1,200 invocations/min per user; 7,000/min and 300/s per installation. `invoke(key, payload, { rateLimitProperties: true })` returns the window.
- For large CSVs: trigger → push to a `consumer` queue (`@forge/events`) → parse in a function with `timeoutSeconds` up to 900.
