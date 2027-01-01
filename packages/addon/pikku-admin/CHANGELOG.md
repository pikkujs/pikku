# @pikku/addon-admin

## 0.12.31

### Patch Changes

- 5288b1f: Say that the admin addon only runs inside an app (`"extension": "embedded"`). It works on the secrets, credentials and files of the app around it, which an addon that runs on its own is not given.
- Updated dependencies [efefffc]
- Updated dependencies [a4496a7]
- Updated dependencies [553f2ed]
- Updated dependencies [811772b]
- Updated dependencies [cb7c9d7]
- Updated dependencies [f578edf]
  - @pikku/core@0.12.182

## 0.12.30

### Patch Changes

- aa1eebd: `admin:getRateLimitRefusals({ since })` returns how many calls each route or tool refused for being over its rate limit, per hour. It needs the new scope `admin:rateLimits:read`, which `admin` already covers. Its `since` says when counting began, from the new optional `RateLimitService.refusalsSince`, which `InMemoryRateLimitService` sets.
- Updated dependencies [7f2ddba]
- Updated dependencies [e310c57]
- Updated dependencies [cd65d07]
- Updated dependencies [aa1eebd]
- Updated dependencies [ff9b06d]
- Updated dependencies [a467492]
- Updated dependencies [7447dd8]
- Updated dependencies [c10a8b2]
- Updated dependencies [4e73fb7]
- Updated dependencies [2ebaed0]
- Updated dependencies [ec06d46]
- Updated dependencies [7d9a689]
- Updated dependencies [2c9a150]
- Updated dependencies [6b12a2d]
- Updated dependencies [cb3441c]
- Updated dependencies [10137ee]
- Updated dependencies [3deb655]
- Updated dependencies [e8fc9d3]
- Updated dependencies [6df5720]
- Updated dependencies [61bdf54]
- Updated dependencies [4c9120e]
- Updated dependencies [fb96fd7]
- Updated dependencies [992857b]
- Updated dependencies [18d38f9]
- Updated dependencies [f21ded5]
- Updated dependencies [8bdea52]
- Updated dependencies [d7a3367]
- Updated dependencies [2b5753b]
- Updated dependencies [23b118b]
- Updated dependencies [b049039]
- Updated dependencies [386cbbc]
- Updated dependencies [216799c]
- Updated dependencies [6b3af55]
- Updated dependencies [0e1dd70]
- Updated dependencies [fb245ca]
- Updated dependencies [a6a12fd]
- Updated dependencies [9eeb796]
  - @pikku/core@0.12.181
  - @pikku/better-auth@0.12.75

## 0.12.29

### Patch Changes

- 6f6d2ca: An administrator can see which relationships an app stores. `admin:graphListRelations` and `admin:graphEdges` are new, read-only and gated by the new `admin:graph:read` scope. For a graph that keeps history they read the links in effect at a moment, each with the time it took effect. Wiring the admin addon still creates no graph tables in an app that uses no graph.

  A `GraphService` and its `temporal` store may now offer `catalog`, which lists the relations and edges they hold. The memory and Kysely providers do. `catalog` can no longer be the name of a graph declared for generated functions.

- c081896: An administrator can see which time series an app holds. `admin:timeSeriesListScopes`, `admin:timeSeriesOverview` and `admin:timeSeriesReadings` are new, read-only and gated by the new `admin:timeSeries:read` scope. An app that records nothing gets no table for it.

  A `TimeSeriesService` may now offer `catalog`, which lists the names, scopes and series that hold readings. The memory and Kysely providers do. `catalog` can no longer be the name of a definition.

- Updated dependencies [6f6d2ca]
- Updated dependencies [c081896]
- Updated dependencies [8a9c4df]
  - @pikku/better-auth@0.12.74
  - @pikku/core@0.12.180

## 0.12.28

### Patch Changes

- 867e695: List Users works on Postgres when user ids are `uuid` or `serial` columns. It compared every id with the text `pikku-platform`, which those columns refuse. The platform principal is now left out by its reserved `.internal` address, whatever its id.
- Updated dependencies [ce1fd36]
- Updated dependencies [9f8db8c]
- Updated dependencies [5441207]
- Updated dependencies [97ca624]
- Updated dependencies [4c6dc68]
- Updated dependencies [ef874cc]
- Updated dependencies [27b14b2]
- Updated dependencies [f299afb]
- Updated dependencies [36550ed]
  - @pikku/core@0.12.177

## 0.12.27

### Patch Changes

- 21909d7: Runtime facts for a Triggers and Chat screen, all additive. `pikku all` now writes `trigger/pikku-trigger-declarations-meta-verbose.gen.json` (`{ disabledTriggers, listenerSources }`, names only; a verbose file that `pikku dist` ships like the others) because the runtime meta leaves out a `disabled` trigger and a `wireTriggerSource` whose function is not a named one; `LocalMetaService.getTriggerDeclarationsMeta()` reads it, and the inspector state now keeps both lists through `serializeInspectorState`. With a `triggerSourceStore`, the trigger runner records each listener's `state`, `startedAt`, `lastFiredAt` and last error, and the messaging runner each registration's `verifiedAt`, `lastMessageAt` and last refusal, through four new optional `TriggerSourceStore` methods (`recordListenerStatus`, `listListenerStatuses`, `recordMessagingStatus`, `listMessagingStatuses`); `lastFiredAt` and `lastMessageAt` are written at most once per 30 seconds, and an app with no store, or a store without the methods, records nothing. `KyselyTriggerSourceStore` keeps them in two new tables (`pikku_listener_status`, `pikku_messaging_status`, schema `runtime-status`: run `pikku db generate`), and keeps working without them until migrated. The admin addon gains `admin:triggerListenerStatus` and `admin:triggerDeclarations` (`admin:triggers:read`) and `admin:messagingStatus` under the new `admin:messaging:read` scope. `admin:triggerSourceList` is unchanged. The messaging runner records a refusal thrown from `verifyWebhook` (a forged Slack POST) as `rejected`, counts a request the adapter let through as verification evidence, debounces refusals, never records a bare GET probe, keeps one write out per source, retries a failed or unanswered one, and gives `flush()` a 2 second deadline; the newest start owns a listener's `state`, so an old process stopping during a rolling restart leaves the new one `running`; the Kysely store only moves its timestamps forward and retries the status-table check instead of switching status off for good. `ADMIN_SCOPE_TREE` in `@pikku/better-auth` now matches `@pikku/addon-admin`'s tree (adds `admin:messaging:read`, `virtualUsers.run` and `virtualUsers.schedule`).
- f4dcde6: Register outbound providers and conversations with `wireMessaging` from `#pikku/messaging` or `@pikku/core/messaging`. Use `wire.messaging.reply` or return a message to reply in the originating Slack thread. Run `pikku update --update` to migrate legacy imports and recognized handler references, then run `pikku all`. The listener service is now `LocalMessagingService` from `@pikku/core/services/local-messaging`. Studio setup uses `definePlugin({ messaging })` and the admin status query uses `admin:messagingStatus` with `admin:messaging:read`. Review the runtime status table rename in the migration guide before applying schema changes.

  Messaging adapters can specialize the shared input and reply contracts. Use `InboundMessage` and `OutboundMessage` for portable handlers, or the provider’s types for metadata and rich content. `wireMessaging` checks the handler against its adapter.

- 1787069: Workflow summary for consoles: `WorkflowRunService.getWorkflowSummary({ since })` returns per-workflow run counts by status since a date, runs running now, the latest start, the top failed steps, slow running runs and approximate storage, all from indexed queries and write-time counters. `clearRuns` deletes a workflow's finished runs older than a date, `recountStorage` backfills the storage counters, and `listRunPage` pages through every run of a workflow by keyset (sorted by start, last update, status or duration). The admin addon exposes them as `getWorkflowSummary`, `clearWorkflowRuns`, `recountWorkflowStorage` and the list function `listWorkflowRuns`. Kysely stores keep the counters, and the listing's extra indexes on `workflow_runs`, in a new optional `workflow-storage` schema; run `pikku db generate` and `pikku db migrate` to create it.

  The admin functions take dates as ISO 8601: a bare date (`2026-03-01`, UTC midnight) or a timestamp with `Z` or an offset. A timestamp without a zone is refused, since JavaScript would read it in the server's zone. A run filter gives each field once; an empty status list selects no runs.

  Upgrading a Redis store: the summary, the run listing and `clearRuns` read indexes that only runs written after the upgrade are in. Run `recountStorage()` (or the admin `recountWorkflowStorage`) once, while workflow writes are quiet, to index the runs written before it. `clearRuns` leaves a `cancelled` run alone for `CANCELLED_CLEANUP_GRACE_MS` (5 minutes) after its last update, since compensation may not have started yet.

  A `listRunPage` cursor whose sort values are not ones the store hands out (a start time that is not a time, say) is refused with `BadRequestError` instead of returning an empty page. On MongoDB, writing a step for a run that no longer exists, or that a cleanup has claimed, throws `WorkflowRunNotFoundError` and leaves no step behind.

  On MongoDB, a deletion that was interrupted leaves its run claimed and hidden, with some of its steps already gone. The next `clearRuns` for that workflow finishes it once the claim's lease has lapsed, whatever that call's own cutoff, statuses or `keepFailed`, and counts it among the runs it deleted.

- Updated dependencies [c4b11aa]
- Updated dependencies [64f13c1]
- Updated dependencies [7bbedc4]
- Updated dependencies [2bc6cac]
- Updated dependencies [27c278a]
- Updated dependencies [7726ed9]
- Updated dependencies [3441484]
- Updated dependencies [36eb173]
- Updated dependencies [aac5ad9]
- Updated dependencies [a80e79d]
- Updated dependencies [47a04c6]
- Updated dependencies [0ab2c07]
- Updated dependencies [5d05e5a]
- Updated dependencies [344e6ad]
- Updated dependencies [903fdad]
- Updated dependencies [344f435]
- Updated dependencies [a451499]
- Updated dependencies [26d3590]
- Updated dependencies [85ac3ee]
- Updated dependencies [bccfb86]
- Updated dependencies [3cb5bb9]
- Updated dependencies [e279a57]
- Updated dependencies [231b4fa]
- Updated dependencies [8651ed6]
- Updated dependencies [d20f288]
- Updated dependencies [96bd3ca]
- Updated dependencies [065b3e2]
- Updated dependencies [25b3d31]
- Updated dependencies [9628e5c]
- Updated dependencies [420d61b]
- Updated dependencies [39db7ce]
- Updated dependencies [f6a3586]
- Updated dependencies [8a9046a]
- Updated dependencies [ad6757c]
- Updated dependencies [3ab0235]
- Updated dependencies [9628e5c]
- Updated dependencies [14d0ce9]
- Updated dependencies [ae38dfc]
- Updated dependencies [a8c4427]
- Updated dependencies [90469f4]
- Updated dependencies [53e5999]
- Updated dependencies [21909d7]
- Updated dependencies [c8ecdff]
- Updated dependencies [77ba76c]
- Updated dependencies [9cdef78]
- Updated dependencies [f4dcde6]
- Updated dependencies [1787069]
  - @pikku/core@0.12.174
  - @pikku/better-auth@0.12.72

## 0.12.26

### Patch Changes

- c24062c: Allow schedules to run under a declared service account. Enable service accounts on the Better Auth machine user plugin, migrate the stage, sync its system roles and provision the reviewed accounts before enabling a bound schedule. Regenerate with a matching CLI and inspector. Existing unbound schedules keep their caller semantics.
- Updated dependencies [c24062c]
  - @pikku/core@0.12.173
  - @pikku/better-auth@0.12.71

## 0.12.25

### Patch Changes

- c4b5307: `ContentService.listFileInfoByPrefix(bucket, prefix, visibility?)` lists files with their size in bytes, when they last changed (ISO 8601) and a content type (the extension's, where the store does not report one). `listFilesByPrefix` is unchanged. Implemented in local, scoped, S3 and B2 content. The admin addon's `contentListFolder` files gain `size`, `lastModified` and `contentType`, its folders gain `size` and `lastModified`, and `contentListBuckets` buckets gain `totalSize` and `lastModified`.
- Updated dependencies [757c808]
- Updated dependencies [eeb87ec]
- Updated dependencies [c4b5307]
- Updated dependencies [d758611]
- Updated dependencies [13806d4]
- Updated dependencies [92388cb]
- Updated dependencies [c338992]
- Updated dependencies [f3e1500]
- Updated dependencies [05597fd]
- Updated dependencies [cb15d73]
  - @pikku/core@0.12.171
  - @pikku/better-auth@0.12.70

## 0.12.24

### Patch Changes

- ecbbc3e: Admin addon: the People screens' backend. `listUsers` now says what kind of account each user is (person, bot or guest), when they last signed in and their two-step state, and takes `filter` and `includeCounts`. New: `getUser`, `revokeUserSession`, `unlockUserTwoFactor`, `resetUserTwoFactor`, `createUserApiKey`, `revokeUserApiKey`, `createMachineUser`, `setMachineUserOwner`, `getSignInSetup` and `setSignInPolicy`, with new `admin:users:twoFactor`, `admin:users:keys`, `admin:users:machine`, `admin:signin:*`, `admin:orgs:*` and `admin:apps:*` scopes.

  `@pikku/better-auth` gains the `pikkuMachineUser()` and `pikkuTwoFactorPolicy()` plugins, the `PIKKU_SIGN_IN_POLICY` helpers (`parseSignInPolicy`, `validateSignInPolicy`, `mustUseTwoFactor`) and the helpers behind the new functions.

  The org, team and OAuth app functions: `listOrganizations`, `getOrganization`, `createOrganization`, `deleteOrganization`, `addOrganizationMember`, `setOrganizationMemberRole`, `removeOrganizationMember`, `inviteToOrganization`, `cancelInvitation`, `resendInvitation`, `setOrganizationMemberLimit`, `createTeam`, `getTeam`, `deleteTeam`, `addTeamMember`, `removeTeamMember`, `listOAuthClients`, `rotateOAuthClientSecret`, `revokeOAuthClientTokens`, `setOAuthClientDisabled` and `setOAuthClientOwner`.

  `@pikku/code-edit` gains the dependency-free `@pikku/code-edit/auth-source-edit` entry: `AUTH_PLUGIN_RECIPES`, `AUTH_PLUGIN_OPTIONS`, `CORE_AUTH_SECTIONS` and a token-scanning editor for the `pikkuBetterAuth(...)` file (`setAuthPlugin`, `authPluginsIn`, `setAuthPluginOption`, `readAuthOptions`, `setAuthOptions`) that turns a plugin or a setting on and off as a text edit.

  `@pikku/core`: an addon's `variableGrants` and `globalVariables` now also hold on the RPC call path (`rpc.invoke` and the exposed RPC routes), where they were dropped.

- c3307a0: Organization admin: decisions read every row instead of a capped page, hooks
  and invitation mail run outside the per-organization queue, a failing
  after-hook is logged instead of failing a saved change, a failed post-insert
  check undoes its insert, `beforeAddMember` cannot move the row to another
  person or organization, a direct add hands `membershipLimit` the person being
  added, cascades detect real transactions, and deleting an organization or team
  clears sessions kept in secondary storage. `variableSet` refuses an alias that
  resolves to `PIKKU_SIGN_IN_POLICY`. The auth source editor no longer swallows a
  bare side-effect import when it removes a template's import.
- 9e9ba73: The generated admin addon wiring now sets `globalVariables`. `admin:variable*` and the sign-in policy (`getSignInSetup`, `setSignInPolicy`) read and write variables by name at runtime, which a scoped variables service refuses, so they failed under the standard wiring.
- Updated dependencies [f4ad4a5]
- Updated dependencies [ecbbc3e]
- Updated dependencies [c3307a0]
- Updated dependencies [efd1e60]
- Updated dependencies [5c88547]
- Updated dependencies [3129e14]
- Updated dependencies [d654312]
- Updated dependencies [1870ef4]
- Updated dependencies [d53e6cd]
- Updated dependencies [853926a]
- Updated dependencies [88937cb]
- Updated dependencies [a317cc1]
- Updated dependencies [33728e3]
- Updated dependencies [417266e]
- Updated dependencies [cac979e]
- Updated dependencies [fddca48]
- Updated dependencies [79a22df]
  - @pikku/core@0.12.170
  - @pikku/better-auth@0.12.69

## 0.12.23

### Patch Changes

- 694b260: The published package now ships `.pikku/addon/pikku-custom-types.gen.d.ts`, which its RPC map declarations import. Without it, a project with `skipLibCheck` saw every RPC's input and output as `any`. The build now runs `pikku dist` after `tsc` instead of copying files by hand, so the rest of the generated meta ships too.
- 1f7bcb9: Attention funcs run as plain function calls instead of persisted workflow runs, so a `1m` schedule no longer creates thousands of workflow runs an hour. A check is stored as its result, or `failed` when it throws or, on the timer, overruns, and no run history is kept.

  **Action needed:** set `scaffold.attention: true` in the app's `pikku.config.json`, or attention funcs never run. It generates one timer (`pikkuAttentionRefresh`, every minute) that checks what is older than each func's `every`, `getAttention` and `refreshAttention` with `widget` typed to the declared ids, and the `ATTENTION_CHECK_TIMEOUT_MS` and `ATTENTION_REFRESH_CONCURRENCY` variables. Registering a func no longer schedules anything.

  `getAttention` and `refreshAttention` are no longer functions of the admin addon: call them without the `admin:` prefix. `refreshAttention` no longer needs the `workflowService` and runs with the app's services. A func can set its own `timeout`.

- Updated dependencies [b6537c1]
- Updated dependencies [1f7bcb9]
- Updated dependencies [aaa22ea]
- Updated dependencies [59a6219]
- Updated dependencies [e212b3e]
- Updated dependencies [5eb6060]
- Updated dependencies [4443455]
- Updated dependencies [659bddc]
- Updated dependencies [5612afc]
- Updated dependencies [d290fa8]
- Updated dependencies [5e8129e]
- Updated dependencies [a1667b5]
- Updated dependencies [82b3c3e]
- Updated dependencies [31f0f30]
- Updated dependencies [c6e5c00]
- Updated dependencies [258146e]
- Updated dependencies [fd86157]
  - @pikku/core@0.12.167
  - @pikku/better-auth@0.12.68

## 0.12.22

### Patch Changes

- 0067acf: `@pikku/addon-admin` manages a project's own stored files: `contentListBuckets` (the buckets `pikku.config.json` declares, which backends use each, how many files each holds on its private and public side, whether the store could reach it, and the upload size limit), `contentListFolder` (one level of a declared bucket: its folders with file counts and its files with the side each is on), `contentDownloadUrl` (a signed one-hour link on the private side, the plain link on the public side), `contentDeleteFile` and `contentDeleteFolder` (refuses the top of a bucket). Reads need the new `admin:content:read` scope and deletes `admin:content:manage`; both are added to `ADMIN_SCOPE_TREE` in `@pikku/better-auth`. Every call refuses a bucket the project does not declare. The addon needs the whole store, so the `wireAddon` `pikku all` generates for it now sets `globalContent`; a hand-wired admin addon must set it too.
- Updated dependencies [0067acf]
- Updated dependencies [7b61cf8]
  - @pikku/better-auth@0.12.67
  - @pikku/core@0.12.166

## 0.12.21

### Patch Changes

- 85c3ea6: Virtual users can be run from the admin addon, and a run now does what the person came to do.

  - `admin:runVirtualUser` and `admin:setVirtualUserSchedule` (scopes `admin:virtualUsers:run` and `admin:virtualUsers:schedule`) start and schedule runs with nothing generated: the declarations and environments are read from meta (`resolveDeclaredVirtualUsers`, `MetaService.getVirtualUserEnvironmentsMeta`). Production stays refused.
  - A run's goals are the virtual user's declared `goals` plus any given for that run. Goals are no longer derived from scenarios: `deriveIntents` and `intentsForVirtualUser` are removed.
  - Approval-gated functions are offered to a virtual user like any other. `--allow-approval` is removed from `pikku virtual-user run`.
  - The model is shown a whole response, up to 20,000 characters, instead of the record's 600-character excerpt.
  - Only `expose: true` agents are offered to a virtual user.
  - An addon always runs under the app's tracer, so a call into an addon stays in the caller's trace. The generated `pikkuAddonServices` forwards `tracer`.
  - A singleton-only function with no audit config still gets an `auditLog`.
  - `pikku dev` creates the virtual-user run and schedule stores whenever a database is configured.
  - A scenario step's `{ virtualUser: dana }` is read when `dana` was destructured from `virtualUsers` (`const { dana } = virtualUsers`), in both inspectors. It was read as naming nobody, so the scenario recorded no cast.

- Updated dependencies [85c3ea6]
- Updated dependencies [960c49a]
- Updated dependencies [d285dfc]
- Updated dependencies [0ef7e53]
- Updated dependencies [b0527f3]
- Updated dependencies [9de0849]
- Updated dependencies [cb1693c]
- Updated dependencies [2702108]
- Updated dependencies [22c255f]
  - @pikku/core@0.12.165

## 0.12.20

### Patch Changes

- 6f7b3a1: `pikkuAttentionFunc({ widget, every, func })` declares in a `*.attention.ts` file whether a widget of an addon's arranged screens needs a look. It runs as the workflow `attention.<widget>` (a retried get step, then a store step), stores every run per project and widget with `updatedAt`, and refreshes on its `every` schedule and on demand. `@pikku/core/attention-func` exports it with `getAttention` and `refreshAttention`; `@pikku/addon-admin` exposes both as `getAttention` and `refreshAttention` functions. `pikku all` refuses a `widget` that is not a slot of the plugin's own arranged screens, naming the plugin.
- Updated dependencies [6f7b3a1]
- Updated dependencies [34929df]
- Updated dependencies [d340ea3]
- Updated dependencies [32d3ae5]
- Updated dependencies [fdca6f2]
- Updated dependencies [aaad408]
  - @pikku/core@0.12.163

## 0.12.19

### Patch Changes

- 1613951: New `admin:inviteUser` `{ email, name?, role? }` → `{ userId, created }`, gated by `admin:users:create`: trims and lowercases the email, creates the account without a password when there is none (reusing an existing one), mails a sign-in link through the `magicLink()` plugin, then grants `role`. A role needs `admin:scopes:manage` and must exist, both checked before anything is created. Calling it again sends a new link and grants the role if it is not yet held. Refusals are registered errors whose message starts with `USER_BANNED` (422), `UNKNOWN_ROLE` (400) or `MAIL_FAILED` (422; the account is kept and no role is granted, and a missing `magicLink()` plugin keeps better-auth's wording after the code).
- 711c03a: Tag every function of the admin addon with one `admin:<domain>` tag (users, scopes, flags, git, themes, …) so the code city splits the addon into one building per domain. The tags are in the addon's function metadata and have no effect at runtime.
- Updated dependencies [6da4140]
- Updated dependencies [cbfc133]
- Updated dependencies [5bee160]
- Updated dependencies [fa51478]
- Updated dependencies [21eb299]
- Updated dependencies [57ddb6d]
- Updated dependencies [2d788a3]
  - @pikku/core@0.12.161

## 0.12.18

### Patch Changes

- `@pikku/addon-console` is removed from the repository and will no longer be published. The CLI drops everything that supported it: `scaffold.console` and its generated files, `pikku enable console`, the `PIKKU_CONSOLE_TOKEN` bearer middleware in the generated auth wiring, the console steps of `pikku ci`, the `/console/knowledge` link in `pikku knowledge plan` output, and the `pikku:console` scope from the studio session (it is now `['admin']`). What remains of the console's functions moves to Pikku Studio. See docs/MIGRATION.md.
- Updated dependencies [b2fe534]
- Updated dependencies
  - @pikku/core@0.12.160

## 0.12.17

### Patch Changes

- 9976f7b: The generated `wireAddon` for `@pikku/addon-admin` now sets `globalSecrets` (and widens the `globalCredentials` reason), so `admin:secretHas`, `admin:secretGet`, `admin:secretSet` and the variable functions are no longer refused with `Access denied to secret key` for every caller. Apps that wire the admin addon by hand must add `globalSecrets: '<reason>'` too; see the addon README.
- daa8c4c: The secret, variable, installed-addon, scorer and access functions move from `@pikku/addon-console` to `@pikku/addon-admin` and are deleted from the console: `admin:secretGet|secretHas|secretSet`, `admin:variableGet|variableSet`, `admin:getInstalledAddons`, `admin:getAddonInstances`, `admin:getScorers` and `admin:getMyAccess`. Secrets, variables and addon reads are gated by the new `admin:secrets:read|write`, `admin:variables:read|write` and `admin:addons:read` scopes (also added to `ADMIN_SCOPE_TREE`), replacing `pikku:console:secrets:*`, `pikku:console:variables:*` and `pikku:console:addons:read` for these functions. The console's `startVirtualUserRun` and `setVirtualUserSchedule` pass-throughs are deleted; call the host functions directly. The addon forwards the host's `secrets`, `variables` and `metaService`. See docs/MIGRATION.md.
- ab60937: Add an optional `AuditService.verify()` for tamper evidence, and surface it as an optional `intact` field on `admin:getAudits`. Absent when the sink does not implement `verify`.
- 1a14a30: `WiringService`, `readAllMeta` and the `AllMeta` types now live in `@pikku/core` (MIT), exported as `@pikku/core/services/wiring-service`, so Studio and the controlplane can share them. `@pikku/addon-console` no longer exports them (the `@pikku/addon-console/services` entry is removed). `@pikku/addon-admin` gains `agentCredentialCheck` under `admin:credentials:read`, reading the agent from running state, and the console's `agentCredentialCheck` is removed. See docs/MIGRATION.md.
- Updated dependencies [daa8c4c]
- Updated dependencies [7d93a3d]
- Updated dependencies [ab60937]
- Updated dependencies [04a22b1]
- Updated dependencies [353bc05]
- Updated dependencies [17d754e]
- Updated dependencies [1a14a30]
- Updated dependencies [058b973]
- Updated dependencies [9a54796]
- Updated dependencies [d8d339a]
- Updated dependencies [f3afcf0]
- Updated dependencies [1ff018a]
- Updated dependencies [f6a9add]
- Updated dependencies [9796787]
- Updated dependencies [83e1d1f]
  - @pikku/better-auth@0.12.66
  - @pikku/core@0.12.159

## 0.12.16

### Patch Changes

- 3099125: The workflow-run, agent-thread, webhook-delivery and virtual-user read functions move from `@pikku/addon-console` to `@pikku/addon-admin`, because a deployed stage has those and no console. Call them as `admin:getWorkflowRuns`, `admin:getAgentThreads` and so on, under the new `admin:workflows`, `admin:agents`, `admin:webhooks:deliveries` and `admin:virtualUsers` scopes. `scaffold.console` no longer generates `/workflow-run/:runId/stream`; the new `scaffold.admin` generates the `@pikku/addon-admin` wiring and that route as `ref('admin:streamWorkflowRun')`. `startVirtualUserRun` and `setVirtualUserSchedule` stay in the console because they read the project's meta from disk. `@pikku/better-auth`'s copy of the admin scope tree catches up with the new scopes and the earlier schedules, queues and webhooks
- Updated dependencies [3099125]
- Updated dependencies [be90d6c]
- Updated dependencies [2e4e7ab]
- Updated dependencies [54173f6]
- Updated dependencies [1be4b68]
  - @pikku/better-auth@0.12.64
  - @pikku/core@0.12.154

## 0.12.15

### Patch Changes

- c2314ca: Separate the mesh from remote addons, make addon `expose` opt-in, and stop passing remote addon errors through.

  **Breaking — the mesh is renamed.** `PIKKU_REMOTE_SECRET` → `PIKKU_MESH_SECRET`, `POST /remote/rpc/:rpcName` → `POST /mesh/rpc/:rpcName`, `rpc.remote()` → `rpc.mesh()`, `pikkuRemoteAuthMiddleware` → `pikkuMeshAuthMiddleware`, `@pikku/core/remote` (`buildRemoteHeaders`) → `@pikku/core/mesh` (`buildMeshHeaders`), `pikku enable remote-rpc` / `scaffold.remoteRpc` → `pikku enable mesh-rpc` / `scaffold.meshRpc`, and the queue `pikku-remote-internal-rpc` → `pikku-mesh-rpc`. Mesh tokens now use audience `pikku-mesh` and HKDF info `pikku:mesh-session`, so every unit of a split deploy must be released together. `remote: true` on a function is unchanged.

  **Breaking — `wireAddon({ expose })` is opt-in.** Installing an addon no longer puts its `expose: true` functions on `POST /rpc`. `expose: true` on the wiring opens them, a list opens the named ones, and a list can no longer open a function the addon did not declare `expose: true` (PKU343). The "exposed function has no gate" warning moves from the addon's own build to the app that opts in. OpenAPI-generated addons now declare every operation `expose: true`, so their install-time lists keep working.

  **Breaking — `wireRemoteAddon` uses the host's public RPC route.** Calls go to `{serverUrl}/rpc/<fn>` with `{ rpcName, data }` and `x-pikku-remote-contract: 1`; a host answers such a call only for functions that are `expose: true` and `remote: true`. `wireRemoteAddon` gains `expose` (forwarded from `rpc.exposed`, after the caller's `addonMayReach` check), `timeoutMs` (default 30s) and a `headers` hook. `RemoteAddonRequestError` is removed: a registered `PikkuError` named by a 4xx is rebuilt with its status and message, any other 4xx becomes the standard error for its status without the body, and a 5xx, network failure or unreadable body becomes `RemoteAddonFailedError` (502) and is logged on the consumer. A timeout is `RemoteAddonTimeoutError` (504).

- Updated dependencies [c416188]
- Updated dependencies [c2314ca]
- Updated dependencies [bf1b54c]
- Updated dependencies [6fe33e9]
  - @pikku/core@0.12.146

## 0.12.14

### Patch Changes

- 19895c4: Every publishable package now ships only what it needs,, as `@pikku/core` does:

  - A `files` allow-list: `dist` (and `@pikku/aws-services`' `scripts`), plus the `README.md`, `LICENSE` and `package.json` npm always includes. Tarballs no longer carry `knowledge/`, `run-tests.sh`, test fixtures, stray `src/` files, the CHANGELOG or `tsconfig.tsbuildinfo`.
  - `build` deletes `dist/` and `tsconfig.tsbuildinfo` first (`bun run clean`), so a local publish can no longer ship modules whose sources were deleted.
  - `./package.json` is exported, so `import pkg from '@pikku/<name>/package.json'` resolves under an `exports` map.

- Updated dependencies [3a9c9d8]
- Updated dependencies [dc952a8]
- Updated dependencies [7e44a0c]
- Updated dependencies [65682fc]
- Updated dependencies [c702ed6]
- Updated dependencies [8ec91f0]
- Updated dependencies [ffbe1a2]
- Updated dependencies [9999ec1]
- Updated dependencies [228faad]
- Updated dependencies [84de1eb]
- Updated dependencies [e659614]
- Updated dependencies [6c79f8d]
- Updated dependencies [fa308d4]
- Updated dependencies [0a4676a]
- Updated dependencies [674af8a]
- Updated dependencies [135811c]
- Updated dependencies [2e05e48]
- Updated dependencies [40855aa]
- Updated dependencies [a88391a]
- Updated dependencies [3df9013]
  - @pikku/core@0.12.144
  - @pikku/better-auth@0.12.57

## 0.12.13

### Patch Changes

- de9af6a: RPCs for Pikku Studio's migrated screens. Runtime state that must be visible on a deployed app lives in `@pikku/addon-admin`; local-copy tools stay in `@pikku/addon-console`.

  `@pikku/addon-admin`:

  - `admin:getSchedulerHistory` returns each scheduled task's last run, next run and recent runs, from a new `SchedulerService.getTaskRuns()` (empty by default). `InMemorySchedulerService` records the last 50 runs per cron task with status, duration and error. Scope `admin:schedules:read`.
  - `admin:getQueueHistory({ queueNames?, limit? })` returns live counts and recent jobs per queue, from a new optional `QueueService.inspect(queueName, { limit })`, implemented by `InMemoryQueueService` and `BullQueueService` and forwarded by `SignedQueueService`. Scope `admin:queues:read`.
  - `admin:listIncomingWebhookReceipts` / `admin:getIncomingWebhookReceipt` expose received webhooks, backed by a new `IncomingWebhookService.getReceipt(receiptId)` (null by default; implemented by `KyselyIncomingWebhookService`). Scope `admin:webhooks:read`.

  `@pikku/addon-console`:

  - `console:variableGet` / `console:variableSet` read and write a project variable, gated on `pikku:console:variables:read` / `:write`.
  - `console:runScenarios({ names?, environment? })` starts `pikku scenario run` as a detached child process and returns `{ runId }` to follow through `listScenarioRuns` / `getScenarioRun`, gated on the new `pikku:console:scenarios:run` scope. `pikku scenario run` takes `--run-id <id>` to record under a caller-chosen id.

- Updated dependencies [de9af6a]
  - @pikku/core@0.12.143

## 0.12.12

### Patch Changes

- 39dc189: Breaking: `pikkuFabric` and its `FabricPluginOptions` type are removed from `@pikku/better-auth`, along with the deprecated `fabric` registry entry. An app whose `auth.ts` still imports `pikkuFabric` fails to build on this version; remove the plugin, `FABRIC_AUTH_PUBLIC_KEY` and `FABRIC_STAGE_ID` from it, since Fabric now serves the operator sign-in route itself. The default impersonation gate admits only callers holding `admin:impersonate`, and `pikkuDelegatedAuth` refuses only actor rows. Added: `provisionPersonas` and its option, result and services types are exported, and its services need only an auth getter resolving `$context`. `@pikku/addon-admin` treats any truthy `fabric` marker as a non-person. The auth skill drops the `pikkuFabric` documentation.
- Updated dependencies [39dc189]
- Updated dependencies [f396538]
  - @pikku/better-auth@0.12.55
  - @pikku/core@0.12.140

## 0.12.11

### Patch Changes

- 15c4968: The default runtime path no longer needs `node:*`, `Buffer` or an unguarded `process`, so it loads on edge runtimes (Web APIs only).

  **Breaking:** `FileScenarioRunStore`, `scenarioArtifactContentType` and `scenarioRunSummary` leave the `@pikku/core/services` barrel because they use `node:fs`. Import them from `@pikku/core/services/file-scenario-run-store`. Pre-0.13 breaking changes still ship as a patch.

  **Breaking:** the HMAC helpers in `@pikku/core/hmac` run on Web Crypto, which is async. `hmacSha256Hex`, `hmacDigest`, `verifyHmacSignature` and `verifyPublicKeySignature` now return a Promise; `timingSafeStringEqual` stays synchronous. `WebhookService.sign` and `WebhookService.verify` return a Promise, and so does `verifySlackSignature` in `@pikku/gateway-slack`: `await` them. A function-style `verify` on a webhook source may return a Promise as well. `verifyPublicKeySignature` accepts RSA and EC (P-256, P-384, P-521) PEM keys; Ed25519 and RSA-PSS keys verify as false.

  `isProduction()` (and the `PIKKU_MODEL_ALIASES` and `PIKKU_ENV` reads) now ask the registered singleton services' `variables` service first, then `process.env` when `process` exists. With neither, `isProduction()` is true, so an edge deployment never exposes error details by accident. `LocalVariablesService` resolves its `process.env` default when constructed and falls back to an empty store without `process`.

  Workflow invocation ids use a built-in SHA-1 and stay byte-identical. `@pikku/kysely` and the Cloudflare hibernation server use `globalThis.crypto.randomUUID()` and no `Buffer`; `@pikku/kysely` is marked `sideEffects: false`. `@pikku/ai-deepinfra` reads `DEEPINFRA_API_KEY` only when `process` exists and decodes base64 audio without `Buffer`.

  Runtime tiers. A package declares where it can run in `package.json`: `"pikku": { "runtime": "edge" | "serverless" | "server" }`, with optional per-subpath overrides (`"exports": { "./dev": "server" }`). `server` is the default. `@pikku/core` and the default services are `edge` (core's Node-only subpaths are `server`), `@pikku/better-auth`, `@pikku/addon-admin` and `@pikku/cloudflare` are `serverless` (better-auth statically imports `node:crypto` scrypt), and `@pikku/addon-console` is `server` and must never land in a deployed unit.

  `pikku deploy` now verifies each deployed unit before bundling it. The unit is bundled with esbuild (neutral platform, `workerd`/`worker`/`browser` conditions) under its tier's profile, ahead of the adapter's aliases and stubs so they cannot hide anything, and the build fails when the bundle holds a package declared above the unit's tier or a Node built-in the runtime does not provide. The error names the unit, package, import chain and the fix. A built-in the provider stubs is a warning. On an edge unit, a bundled `InMemory*` class also fails the build. The unit's tier is its `runtime`, else the project's own `pikku.runtime`, else the provider default (`serverless` on Cloudflare). Packages that declare nothing are judged by their imports only.

  `ProviderAdapter.getRuntimeProfile(tier?)` returns the compat date, compat flags, the built-ins the runtime provides (keyed by compat date), the stubbed ones and the externals. The Cloudflare adapter derives `wrangler.toml`, the upload metadata and the bundle externals from it; `node:os` and `node:fs` are not provided before compat date 2025-09-15. The default is `nodejs_compat_v2` with compat date 2024-12-18, which is what `wrangler.toml` and Fabric's live workers already use, so Fabric deploys see no runtime change. Only the direct-API upload in `@pikku/deploy-cloudflare` (`createWorker`, used by its own `deploy()`) moves: it sent `nodejs_compat` with 2024-01-01 before. A newer date or flag is opt-in through the adapter option `new CloudflareProviderAdapter({ compatDate })` or `getCloudflareRuntimeProfile(tier, compatDate)`. From 2025-08-15 `node:http` and `node:https` exist, and from 2025-09-15 `node:os`, `node:fs` (stubbed by the build regardless) and `node:perf_hooks`; the verifier's allowed built-ins follow the effective date. A newer date changes the runtime of every worker deployed with it.

  `declareScopes(['pikku:console'])` (from `@pikku/core/scope`) declares scopes by id without wiring anything. `wireAddon({ scopes })` only requires a scope of an addon's functions; the tree arrives with the addon's metadata, so a role granting `pikku:console` used to fail PKU124 unless the addon was wired, and a wired `@pikku/addon-console` lands in every unit carrying the `/rpc` catch-all. An app that grants the scope without the console now calls `declareScopes` and no longer needs the scaffold or the addon. When the addon is wired its tree and descriptions win and the bare id adds nothing.

  More packages declare a tier after bundling each with the edge profile. `edge`: `@pikku/addon-graph`, `@pikku/pino`, `@pikku/jose`, `@pikku/ai-vercel`, `@pikku/ai-voice`. `serverless`: `@pikku/kysely-postgres` (postgres.js needs `node:buffer`, `stream`, `events`), `@pikku/backblaze` (`copyFile` reads a local file, which the build stubs), `@pikku/gateway-slack` (`@slack/web-api` imports `node:os` and `zlib`). `server`: `@pikku/schedule` (`cron` imports `child_process`), `@pikku/aws-services` (the AWS SDK's Node handler needs `node:http2`), `@pikku/browser` (puppeteer), and `@pikku/modelcontextprotocol` except its `./fetch` subpath, which is `edge`.

  `@pikku/addon-graph` no longer needs `node:crypto` or `Buffer`: the Crypto function hashes and HMACs on Web Crypto (MD5 is built in, since Web Crypto has none) and encodes with `TextEncoder`/`atob`/`btoa`, with output unchanged.

- Updated dependencies [6f11bb5]
- Updated dependencies [0c67e33]
- Updated dependencies [15c4968]
- Updated dependencies [d75a23d]
- Updated dependencies [9b12c8a]
  - @pikku/core@0.12.138
  - @pikku/better-auth@0.12.54

## 0.12.10

### Patch Changes

- 5bce779: Webhook trigger sources are off until someone turns them on, and addons declare their own.

  An addon calls `wireTriggerWebhookSource` in its own package, and an app that wires the addon gets the source (its route included) without declaring it: named and routed after the addon's namespace, so two instances get one each. A source the app declares under the same name wins.

  Every source now has an `enabled` switch in the `triggerSourceStore`, off by default. `reconcileTriggerSources` registers only enabled sources and records each one's `baseUrl` and `labelPrefix`; a disabled source's route answers 404 without running `receive`. New in core: `enableTriggerSource` registers a source with its provider and `disableTriggerSource` stops it receiving, then tears it down, both at the recorded address unless one is given. The admin addon exposes them as `triggerSourceEnable` and `triggerSourceDisable`. The `pikkuTriggerSource` table gains `enabled`, `baseUrl` and `labelPrefix`: run `pikku db generate` for the migration.

- Updated dependencies [dfcd351]
- Updated dependencies [cf40182]
- Updated dependencies [698c7af]
- Updated dependencies [5bce779]
- Updated dependencies [5bce779]
  - @pikku/core@0.12.130
  - @pikku/better-auth@0.12.50

## 0.12.9

### Patch Changes

- 35a0bb6: `admin:flagList` lists a declared flag the store holds no row for, as live and unbacked, instead of leaving it off the board.

## 0.12.8

### Patch Changes

- 658f047: A declared webhook source is a registered one. `reconcileTriggerSources` sets up every declared source with its provider (check, then setup where missing or drifted) and `teardownTriggerSources` removes named ones, recording what was registered in a `TriggerSourceStore` (in-memory, or `KyselyTriggerSourceStore` on `pikku_trigger_source`). The admin addon exposes list, reconcile, teardown and forget under the new `admin:triggers` scopes.
- Updated dependencies [658f047]
- Updated dependencies [de63ab2]
- Updated dependencies [658f047]
- Updated dependencies [658f047]
- Updated dependencies [658f047]
- Updated dependencies [658f047]
  - @pikku/core@0.12.128
  - @pikku/better-auth@0.12.49

## 0.12.7

### Patch Changes

- 4a9dcd2: `admin:listUsers` now pages, counts and can carry roles.

  `ListUsersInput` gains `offset` and `includeRoles`; `ListUsersOutput` gains `total`, and each `User` gains `roles` and `fields`. `total` is how many users match `search`, which is what a pager counts against — `users.length` never was, because it is capped by `limit`.

  ```typescript
  const { users, total } = await rpc.invoke('admin:listUsers', {
    search: 'example.com',
    limit: 50,
    offset: 50,
    includeRoles: true,
  })
  ```

  Paging only means something over a stable order, so the query now sorts newest first rather than however the database felt like returning rows.

  Synthetic principals — the platform credential owner, Fabric service users, scenario actors — are excluded by the query instead of dropped from the page afterwards. Filtering after the fact broke both halves of paging: `limit` had already counted the rows it then discarded, so a page came back short, and `offset` skipped synthetic rows as though they were people, so the same person could appear on two pages or on none.

  `includeRoles` is refused without `admin:scopes:read`. `admin:users:list` says who may see the directory; it does not say who may see what each of those users can do.

  `ScopeService` gains `listRolesForUsers(userIds)`, implemented in `@pikku/kysely`. It answers for every id asked for — an empty array for a user holding no roles, so a caller cannot read a missing key as "holds nothing" — and chunks its `in` list to stay inside the bound-parameter cap. A page of users used to cost one query per row, which on a database reached over the network is a round trip per row.

  ```typescript
  listRolesForUsers(userIds: string[]): Promise<Record<string, string[]>>
  ```

  Anything implementing `ScopeService` outside this repository has to add it.

- Updated dependencies [4a9dcd2]
- Updated dependencies [5ab24ad]
- Updated dependencies [42b7ac3]
  - @pikku/core@0.12.120

## 0.12.6

### Patch Changes

- 78237ac: The console shows feature flags as a launch board, and analytics events as a
  declared catalog.

  A flag's state is four fields — `enabled`, `rolloutPercent`, `declared`,
  `backed` — and none of them is the question an operator actually asks, which is
  how far this has got. The board answers that directly: every declared flag sits
  in the lane its rollout has reached, `dark` → `rolling` → `live`, with
  `attention` for the flags that are not resolving in a way anybody chose.

  Attention is evaluated before every other reading, and that ordering is the
  whole point rather than an implementation detail. A flag declared in code with
  no row in the store fails open, and it reports `enabled: true` with no rollout
  limit — byte-identical to a deliberate full launch. Read the fields in the
  obvious order and the one production-severity state on the board renders as the
  healthiest one. `groupFlagsByLane` also returns all four lanes whether or not
  they hold anything, because a board read by shape must not rearrange itself the
  moment a lane empties.

  Selecting a flag opens its controls beside the board rather than over it: the
  switch, the rollout bucket, and the subjects pinned on or off past that bucket.
  They share one surface because they are read together — "off for everyone except
  these three" is a switch and an override row, and an operator who has to leave
  one screen to see the other is the operator who turns a flag on for everybody by
  mistake. The panel tracks the open flag by name and re-reads it from the list, so
  committing a rollout moves the card and the panel together instead of leaving the
  panel describing the flag as it was before the operator changed it.

  A board whose flags come from a `FeatureFlagSource` — a provider Pikku reads but
  does not own — says so and offers no controls, rather than offering controls that
  would fail.

  The analytics screen is a catalog of what the code declares, read from build-time
  meta: the events a client may emit and the props each carries, with every prop
  rendered as the schema source text the declaration wrote. It is deliberately not
  a volume report — nothing here counts what was emitted — and saying which of the
  two it is turned out to be the only design question the screen had.

  Turning a flag on while it carries no rollout limit now asks first. That press
  is the one irreversible thing the board can do — with no bucket left to hold
  anybody back it admits everyone the flag's capabilities allow — and it used to
  be a single click on a switch. The panel also reports what a mutation is doing
  and what it refused to do: the controls it is waiting on go into a pending
  state, and a failed write raises an inline `<Alert>` rather than reverting in
  silence. The console mounts no notification provider, so the feedback is inline
  where the action is, which is the idiom the rest of the console already uses.

  `@pikku/mantine`'s theme gains four aliases, and they close a contrast defect
  that predates this board:

  ```ts
  '--mantine-color-orange-light': 'var(--app-surface-warning)',
  '--mantine-color-orange-light-color': 'var(--app-amber)',
  '--mantine-color-teal-light': 'var(--app-surface-success)',
  '--mantine-color-teal-light-color': 'var(--app-green)',
  ```

  The theme already documents two colour tiers — TEXT must clear AA, GRAPHIC only
  3:1 — and already pulls Mantine's own variables into that contract rather than
  linting call sites. What it had not covered was Mantine's _light variants_:
  `<Alert color="orange">` renders #d9480f on #ffe8cc at 3.62:1, and
  `<Badge variant="light" color="teal">` at 4.33:1, neither reachable from an
  `--app-*` token because the component never asks for one. The ramp itself is
  deliberately untouched: Mantine conflates `--mantine-color-orange-filled`
  between `c="orange"` text and a `variant="filled"` background, so darkening it
  for light-mode text would make an existing filled badge unreadable in dark mode.
  Eight pre-existing `c="orange"` call sites moved onto the amber TEXT tier in the
  same pass.

  The analytics catalog is grouped by the file that declares each event, and its
  rows are real buttons rather than table cells carrying a tabindex.

  `ShellHeaderAction` gains `loading` and `testId`, and `ActionCluster` gains a
  `measurement` flag. `ShellHeader` sizes its actions by rendering them a second
  time off-screen, and that measuring copy was carrying the same `data-testid` and
  `data-help` as the real one — so every action on a page with a collapsing header
  resolved to two elements. The flags board also moved its two header actions from
  `actionsNode` (documented as the non-collapsing escape hatch) onto the structured
  `actions` array, which is what stopped them clipping off the right edge at 400px.

- Updated dependencies [78237ac]
- Updated dependencies [add56d2]
  - @pikku/core@0.12.111

## 0.12.5

### Patch Changes

- 1c9a55a: Feature flags, declared in source and resolved from two independent booleans.

  `defineFeatureFlags` declares a flag the way `defineScopes` declares a scope —
  the inspector collects it, the CLI emits a `FeatureFlagName` union, and a
  misspelled `featureFlag:` is a type error rather than a gate that silently fails
  open.

  A flag answers two questions that are not the same question. `capable` comes
  from the session's scopes and is per-user, advisory, and protects nothing — it
  hides UI. `available` comes from one global config snapshot, is caller-blind,
  and is the only half the runner enforces: `override(subject) ?? (enabled AND
bucket)`, so "off for everyone except these three organizations" is one row, and
  a kill is one write rather than a fan-out. Authorization stays where it was, in
  the function's own `scopes:` — enforcing capability would make a flag a second
  authorization path OR-ing against them. An unavailable feature throws 503, not
  403, because the caller was allowed; the feature was not on.

  `featureFlag:` is deliberately available on sessionless functions too. It reads
  the config, not the session, so the kill switch reaches a cron task, a queue
  worker and a webhook — which is where it matters most, since nobody is watching
  a UI to notice the feature is off.

  Refresh is pull-on-demand, so the TTL is the kill-switch latency. Where that is
  too long, `invalidate()` is public: a provider's change webhook lands on an HTTP
  wiring, drops the cache, and the next request does the read. It deliberately
  does not fetch — a burst of webhooks would be N round trips, and on a serverless
  runtime the isolate that took the signal may be gone before anything reads the
  result.

  Availability fails open through three layers: a fresh read, then the last good
  cached read, then the compiled declaration. The middle layer is load-bearing —
  dropping straight to the compiled fallback on a blip would switch on every flag
  that was deliberately dark.

  Backing stores split along what they can honestly do. `FeatureFlagSource` is
  read-only (`snapshot()`) and is what a third-party provider implements;
  `FeatureFlagStore` adds the write half and is for stores Pikku owns.
  `@pikku/kysely` ships the store, with declarations synced additively — a removed
  declaration is marked undeclared, never revoked, and a sync never re-enables a
  killed flag. Third-party providers implement the read-only half in the addons
  repository, over plain `fetch` rather than a vendor SDK — those poll on a timer
  belonging to a long-lived process, which a serverless isolate cannot hold
  between requests.

  A client asks for its flags once per session rather than per flag:
  `scaffold.featureFlags` generates a `GET /feature-flags` returning every
  declared flag resolved for the caller, keyed by this app's `FeatureFlagName`.
  Generated into the app rather than shipped in an addon precisely for that union
  — an addon never sees the host's, and could only answer
  `Record<string, boolean>`. It returns `show` alone: sending `available` apart
  from `capable` would tell every visitor which features exist but are dark.

  The write half is the operator's, and lives in `@pikku/addon-admin` beside the
  scope RPCs, under a new `admin:flags` scope. `flagList` reports `writable:
false` rather than failing when flags come from a provider, because a provider's
  own UI is its operator surface and a console full of buttons that 500 is worse
  than a read-only tab. It still lists the flags: a source may report its declared
  set through `declaredFlags()`, and each row carries `backed`, false where the
  provider has never heard of a declared flag. That row is the one worth seeing —
  an absent row fails open, so a dark launch nobody created in PostHog is already
  live for everyone, and a store pikku owns can reconcile that on deploy where a
  provider cannot.

  On the client, `createFeatureFlags` fetches that map once and `useFeatureFlag`
  reads it synchronously after, through the same provider the analytics client
  hangs off. It takes a `bootstrap` map so a server-rendered page hydrates onto
  the answer it already computed: without one there is a gap in which neither
  default is right, since false hides a feature the user has and true flashes one
  they do not. A failed refresh keeps the map already on screen rather than
  relabelling every flag on a blip.

- Updated dependencies [1c9a55a]
- Updated dependencies [1c9a55a]
- Updated dependencies [1c9a55a]
  - @pikku/core@0.12.110
  - @pikku/better-auth@0.12.42

## 0.12.4

### Patch Changes

- 6cec7da: Tell a console screen whose addon isn't wired apart from one that failed.

  The console UI is a static bundle the CLI serves at `/console`, so every screen
  ships to every deployment — but `@pikku/addon-console` edits source files and is
  normally wired in development only, and `@pikku/addon-admin` is a deliberate
  opt-in. The difference used to surface as whichever request a screen happened to
  fire first failing on its own.

  Each addon now carries a `ping` whose only job is to be found. An unwired addon
  fails name resolution and answers `RPCNotFoundError` (404), which means exactly
  one thing: resolution runs before the session check, so 200, a 401 from
  `wireAddon({ auth: true })` and a 403 all still mean _wired_, and so does a
  network error — the screen renders and reports its own failure rather than
  claiming an addon is missing on a dropped connection.

  `admin:ping` is new; `console:ping` already existed and keeps its `{ pong: true }`
  contract. Screens are gated by group in the router, and the addon setup tab's
  OAuth section — the one admin-backed piece of a console-backed screen — gates
  itself inline.

- 551c173: Invite a user instead of choosing a password for them. `admin:createUser` no longer requires a password — an account created without one has no credential row, so it cannot be signed into — and a new `admin:sendSignInLink` mails that user a magic link. With `magicLink({ disableSignUp: true })` a link only ever admits an email that already has a user row, which makes sending one the invitation. The console's create panel sends the link by default (forced when no password is set) and the row menu can send another, both gated on `admin:users:create`.
- Updated dependencies [551c173]
  - @pikku/better-auth@0.12.39

## 0.12.3

### Patch Changes

- 712991d: Ship the generated `pikku-db-meta.gen.json` in `dist`. `pikku all` writes it
  under `.pikku/addon/db/`, but `tsc` only emits the JSON it sees imported and
  nothing imports this one, so it never reached the published package. Every
  consumer running `pikku db generate` then failed with "does not publish
  .pikku/db/pikku-db-meta.gen.json" — an addon that cannot say whether it ships
  tables — which took out the `ai-postgres`, `remote-rpc-pg` and
  `workflows-pg-boss` templates.
- Updated dependencies [bbb9e3b]
  - @pikku/core@0.12.106

## 0.12.2

### Patch Changes

- 32d1280: Prefix the better-auth plugin factories with `pikku`: `pikkuActor`, `pikkuBan`,
  `pikkuFabric`, `pikkuDelegatedAuth` and `pikkuCredentialOAuth`.

  A `betterAuth({ plugins: [...] })` array mixes this package's plugins with
  better-auth's own, and until now nothing at the call site told them apart —
  `plugins: [actor(...), ban(), fabric(...), organization()]` reads as four
  plugins from one place when only the last is better-auth's. The prefix says
  which package a plugin came from where it is actually wired.

  The old names are still exported as deprecated aliases bound to the same
  functions, so no import has to change. Nothing about the plugins themselves
  moved: the `id` each registers under — `pikku-ban`, `actor`, `fabric`,
  `delegated-auth`, `credential-oauth` — is unchanged, so no deployed database or
  session is affected.

  The pieces that read a plugin's _export_ name rather than its id accept both:
  `PLUGIN_REGISTRY` is keyed under the prefixed and the bare name, and the
  `pikku validate` ban/actor checks and the `scaffold.userAdmin` ban check count
  either spelling as wired. Their messages now point at the new names.

- Updated dependencies [32d1280]
- Updated dependencies [a0ed1e8]
  - @pikku/better-auth@0.12.34
  - @pikku/core@0.12.100

## 0.12.1

### Patch Changes

- 7722ceb: Split the addon leaf so an application cannot shadow a linked addon's own

  An addon authored its services through `#pikku/addon`, and so did an
  application installing one. Node keeps those apart — `#pikku/*` is a
  package-private subpath import, resolved against the addon's own
  `package.json` — but tsconfig `paths` are global to a tsx process, and every
  runtime template maps `#pikku/*` onto a sibling package. A linked addon's
  `#pikku/addon` was resolved against the _application's_ leaf, which holds the
  install half and none of the authoring exports, and every template failed to
  boot with `does not provide an export named 'pikkuAddonServices'`.

  The authoring half now sits at `#pikku/addon/setup`. An application generates a
  flat `.pikku/<leaf>`, so there is nothing there for that specifier to match and
  the resolver falls back to Node, which reads the addon's own imports. Addons
  declaring themselves import `pikkuAddonConfig`, `pikkuAddonServices` and
  `pikkuAddonWireServices` from `#pikku/addon/setup`; `wireAddon` and
  `wireRemoteAddon` stay at `#pikku/addon`.

  `wireAddon` and `wireRemoteAddon` also move off `@pikku/core/rpc` onto
  `@pikku/core/addon`. Being reached over rpc is how an addon is called rather
  than what it is, and it put the whole addon surface behind the rpc subpath for
  consumers that only wanted to install one.

- 20d8a39: Split application administration out of the console addon into a new
  `@pikku/addon-admin`.

  `@pikku/addon-console` reads generated metadata, project source and knowledge
  notes from disk, so it only ever runs where there is a project checkout and a
  dev server. That made the console the only way to reach capabilities that have
  nothing to do with a console — listing users, composing roles, granting scopes,
  managing credentials, reading the audit trail — none of which touch a
  filesystem. Those now live in `@pikku/addon-admin`, which depends on nothing but
  `@pikku/core` and `@pikku/better-auth` and can be wired into a deployed
  serverless unit:

  ```ts
  wireAddon({ name: 'admin', package: '@pikku/addon-admin' })
  ```

  It ships the user directory (`admin:listUsers`, `createUser`, `setUserBanned`,
  `removeUser`, `revokeUserSessions`, `setUserPassword`), role and scope
  administration, credential administration and the audit trail.
  `console:getMyAccess` stays where it is: the console reads it to decide what to
  render, and it must not need a second addon wired to boot.
  Each function carries its own `admin:*` scope; the addon deliberately declares
  no `scopes` on `wireAddon`, because addon scopes are required _in addition to_ a
  function's own and an addon-level `admin` would force the umbrella grant on a
  caller granted only `admin:users:list`.

  Breaking for anyone calling these RPCs by name or granting their scopes:

  - `console:getAudits`, `console:getAuditFilters`, `console:scope*` and
    `console:credential*` are now `admin:*`.
  - `pikku:console:audit:read` is now `admin:audit:read`,
    `pikku:console:scopes:{read,manage}` are now `admin:scopes:{read,manage}`, and
    `pikku:console:credentials:{read,manage}` are now
    `admin:credentials:{read,manage}`.
  - The `admin` scope tree gains `credentials:{read,manage}`, `scopes` and
    `audit`. A bare `admin` grant now also covers reading the audit trail and
    administering roles; a role that means to exclude those must spell out the
    leaves it wants.
  - `scaffold.console` gates the console addon on `pikku:console` rather than
    `admin`, since `admin` is now the other addon's tree, and `@pikku/console`'s
    own `AuthGate` requires the same root (`isAdmin` on the auth context is now
    `canUseConsole`). Grant `pikku:console` to whoever should reach the console —
    the two are separate decisions, and a host may hand someone the console
    without handing them the user directory.

  `credentialListUsers` now reports the credentials each user actually holds
  rather than a matrix against the declared set, which is what removed its last
  dependency on the on-disk metadata.

  The `scaffold.userAdmin` generator is superseded by the addon and left in place
  for hosts still on it. Its copy of the `admin` scope tree — and the one exported
  as `ADMIN_SCOPE_TREE` from `@pikku/better-auth` — stay byte-identical to the
  addon's, as pikku still requires of a shared scope root.

- 20d8a39: Drop better-auth's `admin()` plugin.

  `admin()` bundles three unrelated things: a `role` column, fifteen HTTP
  endpoints authorized against that column, and the enforcement that stops a
  banned user from getting a session. Pikku only ever wanted the third. The
  endpoints were never reachable directly — each sat behind a pikku function with
  its own `admin:users:*` scope — so all the plugin added was a second gate on a
  column that had to be kept in step with the scopes it duplicated. That sync
  (`syncProjectedAdminRole`, run on every authenticated request) is now gone
  along with the column.

  User administration is implemented against better-auth's internal adapter
  instead, exported from `@pikku/better-auth` so `@pikku/addon-admin` and the
  `scaffold.userAdmin` generator share one implementation:

  ```ts
  import {
    createAuthUser,
    deleteAuthUser,
    revokeAuthUserSessions,
    setAuthUserBanned,
    setAuthUserPassword,
  } from '@pikku/better-auth'
  ```

  Ban keeps its schema and its enforcement, in a plugin that does nothing else:

  ```ts
  import { ban } from '@pikku/better-auth'

  betterAuth({ plugins: [ban()] })
  ```

  `ban()` adds `banned`, `banReason` and `banExpires` to `user`, refuses to create
  a session for a banned user, and lapses an expired ban at the sign-in that would
  otherwise be refused. It makes no authorization decision of its own, so it never
  needs to know about scopes.

  Breaking:

  - Remove `admin()` from your better-auth `plugins`, and add `ban()` if you ban
    users. `pikku db generate` writes the migration; `user.role` and
    `session.impersonatedBy` are no longer declared by anything.
  - `callAdminApi`, `AdminApiHttpWire`, `syncProjectedAdminRole`,
    `projectedAdminRole` and `ADMIN_ROLE_SCOPES` are removed. `ADMIN_SCOPES`,
    `ADMIN_SCOPE_ROOT` and `ADMIN_SCOPE_TREE` are unchanged.
  - The `scaffold.userAdmin` codegen no longer fails without `admin()`. It now
    fails only when there is no better-auth at all, and warns when `ban()` is
    missing — banning is one capability of six, so the other five still generate.
  - The scope on each function is now the whole authorization decision. Anywhere
    that relied on `user.role` as a backstop no longer has one.

- Updated dependencies [7722ceb]
- Updated dependencies [375c1ff]
- Updated dependencies [20d8a39]
- Updated dependencies [02a70cd]
- Updated dependencies [aeef159]
- Updated dependencies [a281de6]
- Updated dependencies [266e3bc]
- Updated dependencies [02a70cd]
- Updated dependencies [786dae5]
- Updated dependencies [6eef0a0]
- Updated dependencies [20d8a39]
- Updated dependencies [3561d67]
- Updated dependencies [a91c433]
- Updated dependencies [02a70cd]
- Updated dependencies [9537f74]
- Updated dependencies [2b57ca8]
- Updated dependencies [266e3bc]
- Updated dependencies [9fce0f1]
- Updated dependencies [83683a0]
- Updated dependencies [456c88b]
- Updated dependencies [456c88b]
- Updated dependencies [c127273]
  - @pikku/core@0.12.85
  - @pikku/better-auth@0.12.26
