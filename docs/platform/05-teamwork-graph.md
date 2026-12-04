# 05 — Teamwork Graph (TWG) for Forge: verified build notes

Verified 2026-12-02 against developer.atlassian.com, npm tarballs and Atlassian's Bitbucket samples. `[C]` = community-reported, not in official docs. `UNVERIFIED` = could not confirm.
Docs root: https://developer.atlassian.com/platform/teamwork-graph/ · Changelog: https://developer.atlassian.com/platform/teamwork-graph/changelog/

## 0. Status and versions

| Thing | Status | Source |
|---|---|---|
| `graph:connector` + `@forge/teamwork-graph` (ingest) | GA ("Teamwork Graph Connectors are now generally available", blog 25 Jun 2026); manifest page carries no preview banner | https://www.atlassian.com/blog/development/building-teamwork-graph-connectors-forge |
| TWG read API (`requestTeamworkGraph`) | **Preview** since 15 Oct 2026; no enrolment; breaking changes with 1-month notice | changelog |
| Raw `cypherQuery` | **Unavailable to new apps**. Use curated queries or persisted Cypher | /migrate-from-raw-cypher/ |
| Orchestration (`taskRunner`) | Announced 17 Jun 2026 | changelog |

npm (`npm view`): `@forge/teamwork-graph` **5.4.1** (23 Nov 2026; needs >=5.3.1 for validation types, >=5.1.0 for index status), `@forge/api` **8.5.1**, `@forge/bridge` **7.4.0**, `@forge/kvs` 2.1.3, `@forge/cli` 16.0.0. Samples use runtime `nodejs22.x`.

Hard platform limits (https://developer.atlassian.com/platform/teamwork-graph/limitations-and-considerations/):
- Forge only. Connectors: app must be installed in **Jira**. Read API: Jira or Confluence install only.
- "Installing apps with the Teamwork Graph scopes requires **organization administrator** permissions."
- Read API is **asUser only**: "Forge apps can't call the Teamwork Graph API as the app" (bridge doc). In `@forge/api` 8.5.1 typings `requestTeamworkGraph` exists on `AsUserFetchMethods`, not `AsAppFetchMethods` (checked `out/index.d.ts`). So no TWG reads from scheduled triggers, web triggers, or product-event handlers without a user. `asApp().requestAtlassian(route\`/graphql/twg\`)` reportedly works at runtime but is undocumented `[C]`.
- Forbidden connector data: emails, calendar entries, meeting recordings, HRIS, regulated financial/health data, GDPR special categories (manifest ref page banner).
- Runs-on-Atlassian recommended for the read API; egress controls are planned.

## (a) Ingest: `graph:connector`

Ref: https://developer.atlassian.com/platform/forge/manifest-reference/modules/teamwork-graph-connector/ · Tutorial: /build-a-teamwork-graph-connector/

```yaml
modules:
  graph:connector:
    - key: my-connector            # ^[a-zA-Z0-9_-]+$
      name: My Source              # shown to admins and as Rovo Search filter
      icons:                       # both required; URL or resource:<key>
        light: resource:icon-light
        dark: resource:icon-dark
      capabilities:                # optional; omitted => "not declared by developer"
        replicatesPermissions: false
        syncFidelity: upsert       # append | upsert | mirror
        supportsIncrementalSync: false
      objectTypes:
        - atlassian:document
        - atlassian:conversation
      datasource:
        # formConfiguration (form[] + validateConnection.function) only if admin must enter config
        onConnectionChange:
          function: onConnectionChangeFn     # required
      # orchestration: { taskRunner: { function: taskRunnerFn } }   # optional
  function:
    - key: onConnectionChangeFn
      handler: index.onConnectionChange
permissions:
  scopes:
    - write:object:jira
    - read:object:jira
    - delete:object:jira
    - storage:app                  # if using @forge/kvs
```

Object type keys (from SDK 5.4.1 types): `atlassian:document, conversation, message, work-item, project, space, comment, design, video, calendar-event, branch, commit, pull-request, repository, build, deployment, feature-flag, software-service, remote-link, dashboard, deal, customer-org, customer-org-category, test, test-execution, test-plan, test-run, test-status`.
- Indexed in **Rovo Search and Chat**: Branch, Calendar event, Comment, Commit, Conversation, Customer org, Deal, Design, **Document**, Message, Project, Pull request, Repository, Space, Video, Work item. NOT indexed: Build, Deployment, Software service, Test* (https://developer.atlassian.com/platform/teamwork-graph/object-types/).

### Admin "connect" step (mandatory before any ingest)
`forge deploy` -> `forge install` (Jira) -> admin.atlassian.com -> Apps -> site -> **Connected apps** -> app -> View app details -> **Connections** tab -> Teamwork Graph connectors -> **Connect** (enter nickname + form fields). Then Atlassian invokes `onConnectionChange` with `{action: 'CREATED'|'UPDATED'|'DELETED', name, connectionId, configProperties?}` (the docs example nests this under `body`; handle both shapes). **Persist `connectionId`** (KVS): every SDK call needs it. With no `formConfiguration`, `validateConnection` is never called. `validateConnection` is also re-run about every 8 h as a health check: keep it read-only; return `{success:false, reasonCode}` only for admin-fixable problems, throw for transient ones (/connector-health-checks/).

### Ingest SDK
```ts
import { graph, types } from '@forge/teamwork-graph';   // default export also = graph

const now = new Date().toISOString();
const doc: types.DocumentObject = {
  schemaVersion: '1.0',
  id: 'decision-123',                 // external id
  updateSequenceNumber: Date.now(),   // last-write-wins; must increase on update
  displayName: 'Decision: adopt X',
  url: 'https://example.com/d/123',
  createdAt: now,
  lastUpdatedAt: now,
  createdBy: { externalId: 'u1', accountId: '<atlassian accountId>' }, // creates user->doc edge
  permissions: [{ accessControls: [{ principals: [{ type: 'ATLASSIAN_WORKSPACE' }] }] }],
  associations: {
    lastUpdatedAt: now,               // required by SDK type
    set: [{ associationType: 'issueIdOrKeys', values: ['PROJ-123'] }],  // id or key
  },
  'atlassian:document': {
    type: { category: 'DOCUMENT' },   // see gotcha 2
    content: { mimeType: 'text/plain', text: 'Body text that Rovo indexes' },
  },
};
const res = await graph.setObjects({ objects: [doc], connectionId });
const rejected = res.results?.rejected ?? [];
if (!res.success || rejected.length) throw new Error(JSON.stringify(rejected.length ? rejected : res.error));
```
Other methods (all take `connectionId`): `getObjectByExternalId({objectType, externalId})`, `getObjectIndexStatusByExternalId(...)`, `deleteObjectsByExternalId({objectType, externalIds})`, `deleteObjectsByProperties({objectType, properties})` (exactly 1 property; tag objects through `setObjects.properties`, max 5), `setRelationships`, `deleteRelationship`, `setUsers`, `mapUsers`, `setGroups`, `scheduleOrUpdateTask`, `scheduleChildTask`, `updateTaskStatus`. Transport is an app-level call to `/graph/connector/{jira context ARI}`; the SDK throws if the installation has no Jira context.

Conversation (`types.ConversationObject`): requires `displayName`, `description`, `lastUpdatedAt`, and `'atlassian:conversation': { type: channel|direct_message|group_direct_message|group_meeting, membershipType: private|public|shared, workspace, members: [{externalId}] }`. Message: requires `description` and `containerKey: { type: 'atlassian:conversation', value: { entityId } }`.

### Linking to Jira issues (/create-relationships/)
- `associations.set[].associationType: 'issueIdOrKeys'` is supported on Branch, Calendar event, Commit, **Conversation** ("mentioned in"), Deployment, Design, **Document**, **Message**, Pull request. Max 500 associations per object. `associationType: 'atlassian:<type>'` with `values: [{entityId}]` links to other ingested objects (a stub is created if the target is not yet ingested).
- Alternative: `graph.setRelationships({ connectionId, relationships: [{ from: {type:'atlassian:document', value:{entityId:'doc-001'}}, to: {type:'issueId', value:{issueId:'PT-2'}}, type: 'external-document-works-on-jira-work-item', updateSequenceNumber: 1 }] })`, max 100 per call (/connector-reference/relationship-operations/set-relationships/). The full list of accepted `type` strings is UNVERIFIED (docs show only two examples).
- `parentKey`/`containerKey`, `createdBy`, `owners` create hierarchy and user edges.

### Permissions (/permissions/)
Principal types: `USER`, `GROUP`, `ATLASSIAN_WORKSPACE`, `CONTAINER` (SDK also types `EVERYONE`, used by the sample). Without an `auth.provider`, use `ATLASSIAN_WORKSPACE`. Max 500 principals. `USER`/`GROUP` ids must exactly match ids sent through `setUsers`/`setGroups`, otherwise objects are invisible. 5.4.0 added `atlassianAccountId` on USER principals (mutually exclusive with `id`).

### Limits (/rate-limits/, per app+tenant)
`setObjects` 100 objects/request, 1,500 objects/min (50,000/min with `operationType: 'BACKFILL'`). `getObjectByExternalId` 1,500/min. `deleteObjectsByExternalId` 100 ids/request, 500 ids/min. `setUsers` 100/request, 5,000/min. Orchestrated tasks can opt into 15 min via `timeoutSeconds: 900`.

### Deletion
Disconnecting in admin makes Atlassian delete all data for that connection automatically; `DELETED` is only a signal to stop syncing. Per-object deletes go through `deleteObjectsByExternalId`. Declare `syncFidelity: mirror` only if you actually propagate deletes.

### Visibility and latency
No indexing SLA is documented (UNVERIFIED). Poll `graph.getObjectIndexStatusByExternalId` -> `status: INDEXED | NOT_INDEXED | UNKNOWN | UNSUPPORTED_ENTITY`; wait >=60 s between retries; `atlassian:message`, `feature-flag`, `test-status` always return UNSUPPORTED_ENTITY. INDEXED "does not guarantee search ranking or visibility to a particular user". Open public bug **ECO-1679** (Short Term Backlog since Jul 2026): custom Forge connector stuck at 0 indexed objects, no workaround (https://jira.atlassian.com/browse/ECO-1679). Do not make the demo depend solely on Rovo Search showing ingested items; keep a UI path that reads the object back with `getObjectByExternalId`.

## (b) Reading the graph

Guides: /call-the-teamwork-graph-api/ · /curated-queries/ · /persisted-cypher-queries/ · /scopes/ · https://developer.atlassian.com/platform/forge/apis-reference/ui-api-bridge/requestTeamworkGraph/

```js
// backend (resolver or Rovo action invoked by a user)
import api from '@forge/api';
const res = await api.asUser().requestTeamworkGraph(query, variables, operationName);
const { data, errors } = await res.json();     // HTTP 200 even on failure: check errors AND data
// frontend (UI Kit / Custom UI)
import { requestTeamworkGraph } from '@forge/bridge';
const { data, errors } = await requestTeamworkGraph(query, variables);
```
Endpoint: `https://<site>.atlassian.net/gateway/api/graphql/twg` (SDL at `/schema`; GraphiQL at the same URL). Query Builder / TWG Labs: https://teamwork-graph.atlassian.com/query-builder. Smoke test: `query { echo(myString: "hi") }`.

### Scopes: one per object type touched, including intermediate hops
`read:graph:<object>:<product>`. Jira: `issue`, `issue-comment`, `issue-status`, `priority`, `issue-remote-link`, `issue-worklog`, `project` (= JiraSpace), `board`, `sprint`, `version` (all `:jira`). Confluence: `page`, `blogpost`, `comment`, `database`, `folder`, `space`, `whiteboard` (`:confluence`). Atlassian: `user`, `team`, `team-type`, `goal`, `goal-update`, `project`, `project-update`, `tag`, `comment`, `assets-object` (`:atlassian`). Connected tools: `document`, `conversation`, `message`, `work-item`, `pull-request`, `commit`, `branch`, `repository`, `build`, `deployment`, `design`, `remote-link`, ... (`:external`). Loom: `video`, `meeting` (`:loom`). EAP scopes `read:graph:jira` / `read:graph:confluence` are being retired. Forge cap is 50 scopes. Admins can toggle each scope under Connected apps -> app -> Permissions; changes take about 1 min.

### Curated queries (no registration; `first` max 25, default 25)
`atlassianUserAssignedJiraWorkItems(userId)`, `atlassianUserReportedJiraWorkItems`, `atlassianUserPullRequests(userId, roles, since)`, `atlassianUserGoalsAndProjects`, `atlassianUserInTeams`, `atlassianTeamMembers(teamAri)`, `spacesByAtlassianTeam`, `atlassianTeamsBySpace(spaceAri)`, `jiraSpaceWorkItems(spaceAri)`, `atlassianGoalUpdates(goalId)`, `jiraWorkItemGoals(id)`, `jiraWorkItemComments(id, since="P30D")`, `jiraWorkItemLinkedExternalPullRequests(id)`, `jiraWorkItemLinkedExternalDeployments(id)`, `jiraWorkItemLinkedExternalDesigns(id)`, `confluencePageLinkedConfluencePages(id)`, `confluencePageContributors|Creator|Owners(id)`, `atlassianUserRecentlyViewed(userId, since)`, `atlassianUserWorkQuery(userId)`, Loom and calendar variants. Arguments are ARIs; `since`/`window` are ISO-8601 durations.
```graphql
query acme_assignedWork($userId: ID!) {
  atlassianUserAssignedJiraWorkItems(userId: $userId, first: 25) {
    edges { node { __typename ... on JiraWorkItem { id key summary status { name } webUrl } } }
    pageInfo { hasNextPage endCursor }
  }
}
```
Direct object fetch by ARI exists only for `jiraWorkItem(id)`, `atlassianGoal(id)`, `atlassianProject(id)`. ARIs: user `ari:cloud:identity::user/{accountId}`, issue `ari:cloud:jira:{cloudId}:issue/{issueId}`.

### Persisted Cypher (not in the manifest; registered out of band)
1. Register once per traversal shape in TWG Labs (must be a contributor on the app), or `POST https://<site>.atlassian.net/gateway/api/twg/cypher-queries` with `{appId: "ari:cloud:ecosystem::app/<id>", name, cypher, paramsSchema: [{name, type: ARI|STRING|INTEGER|FLOAT|BOOLEAN|JSON, required}]}` -> `201 {queryKey: <uuid>}`; identical text returns `200` with the same key. Needs a logged-in user identity; API tokens were rejected `[C]`.
2. Wait about 1 min (`QUERY_NOT_FOUND` until propagated). Queries are immutable; new text means a new key. Parameters are values only, never labels or relationship types.
3. Execute:
```graphql
query acme_run($queryKey: String!, $queryParams: CypherRequestParams) {
  customQuery(queryKey: $queryKey, queryParams: $queryParams, first: 25) {
    edges { node { columns { key value { __typename
      ... on CypherQueryResultNode { id data { __typename ... on JiraWorkItem { key summary } } }
      ... on CypherQueryResultListNode { nodes { id data { __typename } } } } } } }
    pageInfo { hasNextPage endCursor }
  }
}
```
Only the owning app can run a key (`NOT_OWNER`). Execution errors arrive as HTTP 200 with `data.customQuery: null` and `errors[].extensions.code` (`QUERY_NOT_FOUND`, `QUERY_NOT_ACTIVE`, `INSTALLATION_NOT_FOUND`, `FEATURE_UNAVAILABLE`, ...). Whether a `queryKey` is shared across Forge environments is UNVERIFIED (ownership is per `appId`).

### Object and relationship types (https://developer.atlassian.com/platform/teamwork-graph/api-reference/relationship-types/overview/, 244 types)
Cypher labels are PascalCase (`JiraWorkItem`, `JiraSpace`, `ConfluencePage`, `AtlassianUser`, `AtlassianTeam`, `AtlassianGoal`, `AtlassianProject`, `ExternalPullRequest`, `ExternalDocument`, `ExternalConversation`); edges are snake_case of the relationship name. Useful ones:
- Work: `jira_space_has_jira_work_item`, `jira_work_item_has_child_jira_work_item`, `jira_work_item_blocks_jira_work_item`, `jira_work_item_links_jira_work_item`, `jira_work_item_has_jira_work_item_comment`, `jira_work_item_contributes_to_atlassian_goal`, `jira_work_item_tracks_atlassian_project`, `jira_epic_tracks_atlassian_project`, `atlassian_project_contributes_to_atlassian_goal`.
- People: `atlassian_user_assigned|reported|created|updated|viewed_jira_work_item`, `atlassian_user_is_in_atlassian_team`, `atlassian_team_assigned_jira_work_item`.
- Mentions: `atlassian_user_mentioned_in_jira_work_item`, `..._jira_work_item_comment`, `..._confluence_page`, `..._confluence_comment`, `external_conversation_mentions_jira_work_item`, `external_message_mentions_jira_work_item`.
- Dev: `jira_work_item_links_external_branch|build|commit|design|feature_flag|remote_link|vulnerability`.
- Links/pages: `content_entity_links_entity` (page, comment or work item -> any resolvable entity; TTL 730 days), `confluence_page_has_child_confluence_page`, `confluence_space_links_jira_space`.

## Gotchas
1. **Silent empties**: a missing or admin-disabled scope returns success with no rows; missing the scope for a middle hop empties the whole result. Permission filtering happens after paging, so a short page can still have `hasNextPage: true`.
2. **Docs vs SDK drift**: docs show `category: 'document'` and `associations.set` as an object; SDK 5.4.1 types and the official sample use `'DOCUMENT'`, `set: [...]` plus `associations.lastUpdatedAt`. Follow the SDK and always inspect `results.rejected`.
3. **Your ingested Document -> Jira link is NOT traversable through the read API today.** There is no `jira_work_item_links_external_document` relationship; the docs say document/work-item exposure "may be exposed over time". Queryable for connector data: `atlassian_user_created_documents`, `external_document_has_child_external_document`, conversation/message `..._mentions_jira_work_item`. Connector Project, Space, Video and Test objects are not queryable at all (/querying-ingested-data/). Keep your own issue->object index in Forge storage.
4. `jira_work_item_links_external_pull_request` and `..._deployment` are absent from the relationship list (30 Nov 2026) even though /querying-ingested-data/ mentions them; use the curated `jiraWorkItemLinkedExternalPullRequests` field.
5. Operation names must look like `company_operation` (company >=3 chars, operation >=4), otherwise HTTP 200 with a `DataFetchingException` `[C]`; official examples all use `companyName_xxx`. Pass the same name as the third argument.
6. Read rate limit is undocumented; about 128 calls in 20 s triggered `RATE_LIMIT_EXCEEDED`, and throttled calls can look like zero rows `[C]` (https://community.developer.atlassian.com/t/103629).
7. A scope change is a major version: `forge deploy` then `forge install --upgrade`, and the admin must re-consent.
8. Rovo actions on the agent path: plan for <1 MB payload and <20 s `[C]`.

## (c) Test and demo sites
- Free developer sites may have no Rovo Chat `[C]`; curated TWG queries did work there `[C]`. For Rovo use a Forge demo site: `forge site provision` then `forge install --demo-site` (enterprise Jira, Confluence, JSM and Rovo with seeded data; one per developer; 90 days; the pool can be exhausted) — https://developer.atlassian.com/platform/forge/provision-a-demo-development-site/.
- UNVERIFIED: whether you are org admin on a demo site (needed to install graph scopes and to click Connect in Connected apps). Test this on day 1; fall back to your own site where you are org admin.
- Seeded data matters: goals, teams and PR edges only exist if the site has Atlassian Home/Goals data and a connected dev tool.

Samples: https://bitbucket.org/atlassian/forge-teamwork-graph-examples/src/main/ (`forge-twg-ingestion-gdrive-example`, `forge-rovo-agent`, `forge-twg-dashboards`, `forge-twg-remote-example`).
