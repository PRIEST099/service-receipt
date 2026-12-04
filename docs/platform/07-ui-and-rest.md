# 07 - Forge UI (UI Kit vs Custom UI), module syntax, REST recipes

Verified 2026-12-02 against live docs, the Jira v3 and Confluence v2 OpenAPI specs, and npm. `UNVERIFIED` = no primary source found; test on a dev site. Doc base `D` = https://developer.atlassian.com/platform/forge, modules `M` = `D`/manifest-reference/modules.

## 1. Packages (npm today)

`@forge/react` **12.6.0** (React `^18.2.0`, bundles `react-hook-form`), `@forge/bridge` 7.4.0, `@forge/api` 8.5.1, `@forge/resolver` 2.0.2, `@forge/cli` 16.0.0, `@forge/jira-bridge` 1.3.0, `@forge/confluence-bridge` 4.0.0, `@atlaskit/dynamic-table` 19.3.10 (peer React 18 or 19), `@atlaskit/tokens` 20.15.0. `@forge/ui` (UI Kit 1) is dead; do not use. Runtime `nodejs24.x` recommended. `D`/manifest-reference/

## 2. UI Kit vs Custom UI

UI Kit (GA, needs `@forge/react` >= 10; `render: native`, resource path = a `.jsx` file). Components `D`/ui-kit/components/: Box, Inline, Stack, XCSS, Text, Heading, Button, **DynamicTable**, **Lozenge**, Badge, Tag, **Modal** (`Modal, ModalHeader, ModalTitle, ModalBody, ModalFooter, ModalTransition`; `width` small..x-large/fullscreen), **Form** (+ `useForm`, FormSection, FormFooter), Textfield, TextArea, Select, Checkbox, Radio, Toggle, DatePicker, InlineEdit, Popup, Tabs, SectionMessage, Spinner, ProgressBar, CodeBlock, AdfRenderer, charts (Bar/Line/Pie/Donut/Stack), User/UserPicker, Comment, **Frame**. Preview: **FilePicker**, FileCard, Pagination, Router, Pressable, Bleed, Tile.

- File input: `FilePicker` (Preview) `onChange(files: {data,name,size,type}[])`; props `label`, `description` only. Front-end `invoke` request cap is 500 KB, so large files must go to Forge Object Store, not a resolver payload. `D`/ui-kit/components/file-picker/
- DynamicTable: `head.cells[{key,content,isSortable,width}]`, `rows[{key,isHighlighted,cells:[{key,content,colSpan}]}]`, `rowsPerPage`, `isLoading`, `highlightedRowIndex`, `isRankable`. `content` is any UI Kit node, so cells can hold `Lozenge`, `Text color=...`, or `Box backgroundColor=...`. No per-row colour beyond `isHighlighted`. `D`/ui-kit/components/dynamic-table/
- Colour is **design tokens only**: `Box backgroundColor="color.background.success"`, `Text color="color.text.danger" as="strike|strong|em|span"` (nestable spans), `Lozenge appearance="success|warning|danger|information|discovery|neutral"` (`isBold` deprecated). `xcss` works only on Box and Pressable, no nested selectors. `Text` has no background prop, so **no inline (word-level) background highlight**.
- Hooks: `useProductContext`, `useForm`, `useIssueProperty`, `useContentProperty`, `useSpaceProperty`, `useConfig`. No DOM access (`useRef` to elements, `useLayoutEffect` have limited functionality). `D`/ui-kit/hooks/hooks-reference/

Custom UI: any framework in a sandboxed iframe; resource path = build dir containing `index.html`; assets must be **relative** (`base: './'` in Vite, `"homepage": "./"` in CRA) or you get 403s. Default CSP blocks external scripts, `fetch`, and inline styles; Atlaskit/emotion needs `permissions.content.styles: ['unsafe-inline']`. Call `await view.theme.enable()` for dark mode. `<a href>` is dead in Confluence iframes; use `router.navigate`. `D`/custom-ui/

Frame: embeds one Custom UI resource inside a UI Kit module (`<Frame resource="key" height="400px" />`), talks via `events.emit/on` from `@forge/bridge`. One Frame per module; not available in custom field view mode. `D`/ui-kit/components/frame/

**Verdict.** Line-item table with live colouring: UI Kit is enough (Lozenge/Box/Text tokens in DynamicTable cells) and renders natively without an iframe. Side-by-side diff: UI Kit can do two `Box` columns with red-strike / green `Text` spans, but word-level background highlighting, synced scrolling or a diff library need Custom UI. Recommended: UI Kit everywhere, and put only the diff viewer in a `Frame` (or make that one page Custom UI with `@atlaskit/dynamic-table` + `diff` 9.0.0 / `react-diff-viewer-continued` 4.4.0).

## 3. Module syntax (all take `resource`, `render: native` for UI Kit, `resolver.function`)

```yaml
modules:
  jira:issuePanel:        # above Activity; only users who can edit the issue see the button
    - {key: panel, resource: main, render: native, resolver: {function: resolver},
       title: Checks, icon: 'resource:main-assets;icon.svg', viewportSize: large}  # icon required
  jira:issueContext:      # right-hand collapsible; title + label required
    - key: ctx
      resource: main
      render: native
      title: Risk
      label: Risk
      status: {type: lozenge, value: {label: OK, type: success}}  # default|inprogress|moved|new|removed|success
      dynamicProperties: {function: ctx-status}   # re-evaluated on collapse
  jira:projectPage:       # /jira/{type}/projects/{KEY}/apps/{appId}/{envId}
    - {key: proj, resource: main, render: native, title: Ledger, layout: native}  # UI Kit: native|basic
  jira:adminPage:         # one normal entry + one useAsConfig / useAsGetStarted entry
    - {key: admin, resource: admin, render: native, title: Settings}
  jira:globalPage:        # ONLY ONE per app or deploy fails
    - {key: glob, resource: main, render: native, title: Overview}
  jira:dashboardGadget:
    - key: gadget
      title: Trend
      description: Shows trend
      thumbnail: https://example.com/t.svg   # absolute URL, required
      resource: main
      render: native
      edit: {resource: main, render: native}  # view.submit({...cfg, refresh: 15})
  jira:customField:
    - key: score
      name: Score
      description: App score
      type: number        # string|number|user|group|datetime|date|object
      view: {formatter: {expression: 'value + " pts"'}, experience: [issue-view]}
      edit:
        resource: score-edit
        render: native    # omit for Custom UI
        isInline: true
        experience: [issue-view, issue-create, issue-transition, list-view]
  jira:entityProperty:
    - key: stats-index
      entityType: issue   # issue|user|project
      propertyKey: stats
      values:
        - {path: riskScore, type: number, searchAlias: riskScore}   # number|text|string|user|date
  confluence:globalPage:  # /apps/{appId}/{envId}/{route}
    - {key: cglob, resource: main, render: native, title: Hub, route: hub}       # route required, ^[0-9a-z-]+$
  confluence:spacePage:
    - {key: cspace, resource: main, render: native, title: Hub, route: space-hub}
  confluence:contentBylineItem:
    - {key: byline, resource: main, render: native, title: Drift, tooltip: Open,
       viewportContainer: popup, contentPropertyKey: byline-props-uuid}          # popup|modal
```

- Subpages (`pages`/`sections`) on projectPage and adminPage are **Custom UI only**. `M`/jira-project-page/, `M`/jira-admin-page/
- Context: `useProductContext()` -> `extension.issue.{id,key,type,typeId}`, `extension.project.{id,key,type}`; Confluence: `extension.content.id`; gadget: `extension.gadgetConfiguration`, `extension.entryPoint === 'edit'`.

### Custom field specifics (`M`/jira-custom-field/, updated Nov 27 2026)

- **List view inline edit** (changelog Dec 2 2026, `D`/changelog/): add `list-view` to `edit.experience`; works for UI Kit and Custom UI; `extension.renderContext === 'list-view'`. Without it Jira falls back to the default editor for the data type. **View mode in the list is text only**: `view.resource` is not rendered, only `view.formatter.expression`.
- An entry point with no `experience` is not rendered at all (opt-in). View experiences: `issue-view`, `portal-view`. Edit also has `portal-request`, `issue-bulk-edit` (object type only).
- View rendering is **UI Kit only** (no Custom UI, no Frame). Edit: wrap in `CustomFieldEdit` from `@forge/react/jira`, read `(await view.getContext()).extension.fieldValue`, write `view.submit(value)`.
- `type: object` requires `view.formatter.expression`, otherwise not JQL-searchable.
- The field is created **locked** at deploy; a Jira admin (or REST, section 5) must add it to screens. Its id is `customfield_NNNNN`; find it via `GET /rest/api/3/field` where `schema.custom` = `ari:cloud:ecosystem::extension/{appId}/{envId}/static/{moduleKey}`.
- App-only write without screen/permission checks: `PUT /rest/api/3/app/field/{fieldIdOrKey}/value` body `{"updates":[{"issueIds":[10010],"value":42}]}` (no scope required; `write:app-data:jira` optional).

### Entity property (`M`/jira-entity-property/)

Write `PUT /rest/api/3/issue/{key}/properties/stats` (JSON, max 32,768 chars) then JQL `riskScore > 3` or `issue.property['stats'].riskScore > 3`; `ORDER BY riskScore` works for number/date. Max 100 indexed values per app across all modules (else `jira:entityPropertySet`). `text` supports `~` only, `string` supports `=` only. Indexing lag after write: UNVERIFIED.

## 4. Jira + Confluence in one app (`D`/app-compatibility/)

```yaml
app:
  id: ari:cloud:ecosystem::app/...
  runtime: {name: nodejs24.x}
  compatibility:
    jira: {required: true}
    confluence: {required: false}
```

- Exactly one required product; only Jira and Confluence; **single site**. `forge deploy`, `forge install` (required product), then `forge install -p confluence`. Uninstall optional first.
- One installation ID and one storage partition shared across both; data residency follows the required product.
- Marketplace: **paid listings only** (no free listing). Required product can only change with zero installs.
- Adding scopes is a major version (re-consent: `forge install --upgrade`).
- "Global Apps" (`compatibility: {}`, `global:ui`) are EAP, sign-up required; cannot switch model after first deploy.

## 5. Jira REST recipes (`api.asApp().requestJira`)

```js
import api, { route } from '@forge/api';
const jira = async (method, path, body) => {      // path MUST be a route`` template
  const r = await api.asApp().requestJira(path, { method,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined });
  if (!r.ok) throw new Error(`${method} ${r.status}: ${await r.text()}`);
  return r.status === 204 ? null : r.json();
};
const adf = (t) => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] });
await jira('POST', route`/rest/api/3/issue/${key}/worklog?adjustEstimate=leave&notifyUsers=false`,
  { started: '2026-11-17T09:30:00.000+0000', timeSpentSeconds: 5400, comment: adf('Backfilled') });
```

Scopes are classic (spec: https://developer.atlassian.com/cloud/jira/platform/swagger-v3.v3.json).

| Task | Call | Body essentials | Scope |
|--|--|--|--|
| Create project | `POST /rest/api/3/project` | `key` (<=10, uppercase), `name`, `leadAccountId`, `projectTypeKey`, `projectTemplateKey` | `manage:jira-configuration` |
| Create issue type | `POST /rest/api/3/issuetype` | `name` (<=60), `hierarchyLevel` 0 or -1 | `manage:jira-configuration` |
| Add type to scheme | `PUT /rest/api/3/issuetypescheme/{id}/issuetype` | `issueTypeIds` | `manage:jira-configuration` |
| Create custom field | `POST /rest/api/3/field` | `name`, `type`, `searcherKey` | `manage:jira-configuration` |
| Find screens / tabs | `GET /rest/api/3/screens?queryString=KEY`, `GET /screens/{id}/tabs` | | `manage:jira-project` |
| Add field to screen | `POST /rest/api/3/screens/{screenId}/tabs/{tabId}/fields` or `POST /screens/addToDefault/{fieldId}` | `{"fieldId":"customfield_10050"}` | `manage:jira-project` |
| Bulk create | `POST /rest/api/3/issue/bulk` | `{issueUpdates:[{fields:{project:{key},issuetype:{name},summary,description:ADF}}]}`, **max 50** | `write:jira-work` |
| Worklog | `POST /rest/api/3/issue/{key}/worklog` | `started`, `timeSpentSeconds` or `timeSpent`, `comment` ADF | `write:jira-work` |
| Changelog | `GET /rest/api/3/issue/{key}/changelog?startAt&maxResults` (100/page, oldest first); bulk `POST /rest/api/3/changelog/bulkfetch` `{issueIdsOrKeys(<=1000), fieldIds(<=10)}` | | `read:jira-work` |
| Assign | `PUT /rest/api/3/issue/{key}/assignee` | `{accountId}`; `"-1"` default, `null` unassign; 204 | `write:jira-work` |
| Comment | `POST /rest/api/3/issue/{key}/comment` | `{body: ADF}` | `write:jira-work` |
| Search | `POST /rest/api/3/search/jql` | `{jql, fields, maxResults, nextPageToken}` | `read:jira-work` |
| Users | `GET /rest/api/3/user/assignable/search?project=KEY` | | `read:jira-user` |

- Template keys: software company-managed `com.pyxis.greenhopper.jira:gh-simplified-scrum-classic` / `gh-simplified-kanban-classic`; team-managed `gh-simplified-agility-scrum|kanban`; JSM `com.atlassian.servicedesk:simplified-it-service-management` (`projectTypeKey: service_desk`; needs JSM on the site). Template key cannot be combined with explicit `issueTypeScheme`/`workflowScheme`/`issueTypeScreenScheme`.
- Project/issue-type/field/screen calls need **Administer Jira** for the caller. Whether the app user passes asApp is UNVERIFIED (expected yes with the scope); fallback is `api.asUser()` from a resolver invoked by an admin.
- Screens only exist in company-managed projects; adding fields to team-managed projects by REST is UNVERIFIED. Use `-classic` templates.
- Worklog `started` is backdatable; `author` and `created` are read-only, so an asApp worklog is authored by the app user. Use `asUser()` for a real author. Time tracking must be enabled. Format per spec example `yyyy-MM-ddTHH:mm:ss.SSS+0000`; a trailing `Z` being rejected is 3P.
- Issue `created` and changelog timestamps cannot be set by REST: seeded history will all be dated "now".
- `description`, `environment`, textarea custom fields and comments take ADF; single-line text fields take plain strings.
- Front end: `requestJira` from `@forge/bridge` always runs as the current user (no asApp). `D`/apis-reference/ui-api-bridge/requestJira/

## 6. Confluence v2 recipes (`api.asApp().requestConfluence(route`/wiki/api/v2/...`)`)

v2 accepts **granular scopes only** (spec: https://dac-static.atlassian.com/cloud/confluence/openapi-v2.v3.json).

| Task | Call | Body / params | Scope |
|--|--|--|--|
| Create space | `POST /wiki/api/v2/spaces` | `name` + `key` or `alias`; `description:{value,representation:'plain'}`, `createPrivateSpace` | `write:space:confluence` |
| Get space id | `GET /wiki/api/v2/spaces?keys=KEY` | | `read:space:confluence` |
| Create page | `POST /wiki/api/v2/pages` | `{spaceId, status:'current', title, parentId?, body:{representation:'storage', value:'<p>..</p>'}}`; query `root-level=true` | `write:page:confluence` |
| Update (new version) | `PUT /wiki/api/v2/pages/{id}` | all of `id, status, title, body, version:{number: current+1, message}` | `write:page:confluence` |
| List versions | `GET /wiki/api/v2/pages/{id}/versions?limit=250&sort=-modified-date` | results: `number, createdAt, message, authorId, minorEdit`; cursor in `Link` header / `_links.next` | `read:page:confluence` |
| **Historical body** | `GET /wiki/api/v2/pages/{id}?version=3&body-format=storage` | -> `body.storage.value` (`atlas_doc_format` also valid) | `read:page:confluence` |
| All bodies in one call | `GET /wiki/api/v2/pages/{id}/versions?body-format=storage` | -> `results[].page.body.storage.value` | `read:page:confluence` |
| Version metadata | `GET /wiki/api/v2/pages/{page-id}/versions/{n}` | no body; has `prevVersion`, `nextVersion`, `collaborators` | `read:page:confluence` |
| Page properties | `GET /pages/{id}/properties?key=k`; `POST /pages/{id}/properties` `{key,value}`; `PUT /pages/{id}/properties/{property-id}` `{key,value,version:{number:n+1}}` | | read + `write:page:confluence` |

- v2 create space is documented as "available on tenants with Role-Based Access Control" and needs the create-space permission; asApp success UNVERIFIED. Fallback (not deprecated): v1 `POST /wiki/rest/api/space` `{key,name}` with classic `write:confluence-space`.
- Update requires the **next** version number (GET first); a stale number is rejected (status code UNVERIFIED; spec lists 400, and 409 for spaces requiring content approval). Each PUT creates one version, so successive PUTs build history; no field exists to backdate a version.
- UI Kit shortcut for byline state: `useContentProperty(key)`.

## 7. Limits

- Resolver / UI function 25 s; web trigger 55 s; async-event and scheduled functions 55 s default, up to 900 s with `timeoutSeconds`. Memory 512 MB default, 1,024 max. `D`/limits-invocation/
- Front-end `invoke`: request 500 KB, response 5 MB; back-end invocation payload 5 MB.
- Invocations: 1,200/min per user, 7,000/min and 300/s per install. Egress 100 requests per runtime minute (requestJira/requestConfluence excluded).
- Resources: 50 bundles, 100 MB and 5,000 files each, 1 GB total. Manifest 200 KB. `D`/limits-resource/
- Seeding 200 issues plus worklogs will not fit in 25 s: use an async event consumer or batch per `invoke`.
