# @pikku/better-auth

## 0.12.76

### Patch Changes

- b43140b: A request now says where it came from: `request.remoteAddress()` is the other end of the connection, on the Bun server,
  Express and Fastify. The better-auth handler writes it in `x-pikku-remote-address` (`REMOTE_ADDRESS_HEADER`), replacing
  anything the caller sent, so a sign-in rate limit can count by an address no client can forge.
- Updated dependencies [b43140b]
- Updated dependencies [bb2c5d0]
- Updated dependencies [dcdb8de]
  - @pikku/core@0.12.183

## 0.12.75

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

## 0.12.74

### Patch Changes

- 6f6d2ca: An administrator can see which relationships an app stores. `admin:graphListRelations` and `admin:graphEdges` are new, read-only and gated by the new `admin:graph:read` scope. For a graph that keeps history they read the links in effect at a moment, each with the time it took effect. Wiring the admin addon still creates no graph tables in an app that uses no graph.

  A `GraphService` and its `temporal` store may now offer `catalog`, which lists the relations and edges they hold. The memory and Kysely providers do. `catalog` can no longer be the name of a graph declared for generated functions.

- c081896: An administrator can see which time series an app holds. `admin:timeSeriesListScopes`, `admin:timeSeriesOverview` and `admin:timeSeriesReadings` are new, read-only and gated by the new `admin:timeSeries:read` scope. An app that records nothing gets no table for it.

  A `TimeSeriesService` may now offer `catalog`, which lists the names, scopes and series that hold readings. The memory and Kysely providers do. `catalog` can no longer be the name of a definition.

- Updated dependencies [6f6d2ca]
- Updated dependencies [c081896]
- Updated dependencies [8a9c4df]
  - @pikku/core@0.12.180

## 0.12.73

### Patch Changes

- 7e59d26: The app's own global middleware gets the app's services when it wraps an addon's function, instead of the addon's scoped ones. Middleware that reads the app's variables or secrets no longer fails with `Access denied` on every addon call, and a session middleware registered with `addGlobalMiddleware` now authenticates there. The addon's function and its own middleware stay scoped.
- Updated dependencies [7e59d26]
- Updated dependencies [f94d02a]
- Updated dependencies [1ecc75b]
- Updated dependencies [382dc58]
- Updated dependencies [7762181]
- Updated dependencies [3d3decf]
- Updated dependencies [38efe5f]
- Updated dependencies [43af444]
- Updated dependencies [7762181]
- Updated dependencies [7d89452]
- Updated dependencies [1106fa4]
- Updated dependencies [81b4e3a]
- Updated dependencies [b7795e4]
- Updated dependencies [bc2d77d]
- Updated dependencies [38efe5f]
- Updated dependencies [db3652b]
- Updated dependencies [fe5ce90]
- Updated dependencies [1ec5dbd]
- Updated dependencies [1106fa4]
- Updated dependencies [a001d76]
- Updated dependencies [b144576]
  - @pikku/core@0.12.176

## 0.12.72

### Patch Changes

- 21909d7: Runtime facts for a Triggers and Chat screen, all additive. `pikku all` now writes `trigger/pikku-trigger-declarations-meta-verbose.gen.json` (`{ disabledTriggers, listenerSources }`, names only; a verbose file that `pikku dist` ships like the others) because the runtime meta leaves out a `disabled` trigger and a `wireTriggerSource` whose function is not a named one; `LocalMetaService.getTriggerDeclarationsMeta()` reads it, and the inspector state now keeps both lists through `serializeInspectorState`. With a `triggerSourceStore`, the trigger runner records each listener's `state`, `startedAt`, `lastFiredAt` and last error, and the messaging runner each registration's `verifiedAt`, `lastMessageAt` and last refusal, through four new optional `TriggerSourceStore` methods (`recordListenerStatus`, `listListenerStatuses`, `recordMessagingStatus`, `listMessagingStatuses`); `lastFiredAt` and `lastMessageAt` are written at most once per 30 seconds, and an app with no store, or a store without the methods, records nothing. `KyselyTriggerSourceStore` keeps them in two new tables (`pikku_listener_status`, `pikku_messaging_status`, schema `runtime-status`: run `pikku db generate`), and keeps working without them until migrated. The admin addon gains `admin:triggerListenerStatus` and `admin:triggerDeclarations` (`admin:triggers:read`) and `admin:messagingStatus` under the new `admin:messaging:read` scope. `admin:triggerSourceList` is unchanged. The messaging runner records a refusal thrown from `verifyWebhook` (a forged Slack POST) as `rejected`, counts a request the adapter let through as verification evidence, debounces refusals, never records a bare GET probe, keeps one write out per source, retries a failed or unanswered one, and gives `flush()` a 2 second deadline; the newest start owns a listener's `state`, so an old process stopping during a rolling restart leaves the new one `running`; the Kysely store only moves its timestamps forward and retries the status-table check instead of switching status off for good. `ADMIN_SCOPE_TREE` in `@pikku/better-auth` now matches `@pikku/addon-admin`'s tree (adds `admin:messaging:read`, `virtualUsers.run` and `virtualUsers.schedule`).
- f4dcde6: Register outbound providers and conversations with `wireMessaging` from `#pikku/messaging` or `@pikku/core/messaging`. Use `wire.messaging.reply` or return a message to reply in the originating Slack thread. Run `pikku update --update` to migrate legacy imports and recognized handler references, then run `pikku all`. The listener service is now `LocalMessagingService` from `@pikku/core/services/local-messaging`. Studio setup uses `definePlugin({ messaging })` and the admin status query uses `admin:messagingStatus` with `admin:messaging:read`. Review the runtime status table rename in the migration guide before applying schema changes.

  Messaging adapters can specialize the shared input and reply contracts. Use `InboundMessage` and `OutboundMessage` for portable handlers, or the provider’s types for metadata and rich content. `wireMessaging` checks the handler against its adapter.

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

## 0.12.71

### Patch Changes

- c24062c: Allow schedules to run under a declared service account. Enable service accounts on the Better Auth machine user plugin, migrate the stage, sync its system roles and provision the reviewed accounts before enabling a bound schedule. Regenerate with a matching CLI and inspector. Existing unbound schedules keep their caller semantics.
- Updated dependencies [c24062c]
  - @pikku/core@0.12.173

## 0.12.70

### Patch Changes

- f3e1500: Refresh third-party dependencies across the workspace. The Vite plugins now accept Vite 8, the browser service accepts Puppeteer Core 26.2.0, and React Email accepts Paraglide 3, Magic String 1 and Oxc Parser 0.163 alongside the existing peer versions.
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
  - @pikku/jose@0.12.13

## 0.12.69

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
- Updated dependencies [f4ad4a5]
- Updated dependencies [ecbbc3e]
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

## 0.12.68

### Patch Changes

- 4443455: Update dependencies to their latest versions. The packages that use better-auth now require 1.7.29 or newer. `pikku validate` reports an error for a project on an older better-auth. `pikku db` no longer wraps the database it hands the auth factory to silence Better Auth's schema check, which 1.7.29 runs on first use.
- c6e5c00: An app that configures a sign-in provider now works on a stage whose host proxies it. A provider in `socialProviders` holding the host's placeholder client secret (`oauth-proxy`, exported as `OAUTH_PROXY_PLACEHOLDER_CLIENT_SECRET`) and listed in `OAUTH_PROXY_PROVIDERS` signs in through the proxy; before, this failed with "which the app also configures". A provider with your own credentials is left alone, even when listed.

  **Breaking:** the proxy no longer adds providers the app does not configure. `OAuthProxyConfig.providers` is now the list of provider ids, and `resolveOAuthProxyConfig` no longer reads their secrets or refuses unknown ids. A proxied provider asks for your scopes, so a host that allows only identity scopes refuses wider ones, and the host reads the profile, so `mapProfileToUser` and `getUserInfo` overrides do not apply. A provider that sets `disableSignUp` or `disableImplicitSignUp` is not proxied, and a placeholder provider that is not proxied is turned off.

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
- Updated dependencies [258146e]
- Updated dependencies [fd86157]
  - @pikku/core@0.12.167
  - @pikku/jose@0.12.12

## 0.12.67

### Patch Changes

- 0067acf: `@pikku/addon-admin` manages a project's own stored files: `contentListBuckets` (the buckets `pikku.config.json` declares, which backends use each, how many files each holds on its private and public side, whether the store could reach it, and the upload size limit), `contentListFolder` (one level of a declared bucket: its folders with file counts and its files with the side each is on), `contentDownloadUrl` (a signed one-hour link on the private side, the plain link on the public side), `contentDeleteFile` and `contentDeleteFolder` (refuses the top of a bucket). Reads need the new `admin:content:read` scope and deletes `admin:content:manage`; both are added to `ADMIN_SCOPE_TREE` in `@pikku/better-auth`. Every call refuses a bucket the project does not declare. The addon needs the whole store, so the `wireAddon` `pikku all` generates for it now sets `globalContent`; a hand-wired admin addon must set it too.
- Updated dependencies [7b61cf8]
  - @pikku/core@0.12.166

## 0.12.66

### Patch Changes

- daa8c4c: The secret, variable, installed-addon, scorer and access functions move from `@pikku/addon-console` to `@pikku/addon-admin` and are deleted from the console: `admin:secretGet|secretHas|secretSet`, `admin:variableGet|variableSet`, `admin:getInstalledAddons`, `admin:getAddonInstances`, `admin:getScorers` and `admin:getMyAccess`. Secrets, variables and addon reads are gated by the new `admin:secrets:read|write`, `admin:variables:read|write` and `admin:addons:read` scopes (also added to `ADMIN_SCOPE_TREE`), replacing `pikku:console:secrets:*`, `pikku:console:variables:*` and `pikku:console:addons:read` for these functions. The console's `startVirtualUserRun` and `setVirtualUserSchedule` pass-throughs are deleted; call the host functions directly. The addon forwards the host's `secrets`, `variables` and `metaService`. See docs/MIGRATION.md.
- 83e1d1f: `VIRTUAL_USER_VERIFY_KEY` accepts a single key (unchanged) or a JSON list of `{ kid, publicKey }`, so a stage can hold more than one virtual user statement key. `pikkuVirtualUser({ verifyKey })` and `JoseVirtualUserStatementVerifier` take the same union; a statement naming a `kid` is checked against that key only (unknown `kid` rejected), one without a `kid` is tried against each key. New statements carry a `kid` (the RFC 7638 thumbprint, `okpThumbprint` in `@pikku/core/services`). A malformed verify key now stops the app at start-up rather than failing each sign-in. `signVirtualUserStatement` takes an optional precomputed `kid`; `resolveStatementMint` computes it. `rsaThumbprint` is exported too.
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
  - @pikku/core@0.12.159
  - @pikku/jose@0.12.11

## 0.12.65

### Patch Changes

- e825b1a: A session can carry `impersonated?: { by: string }`, the id of the real user acting as the session's user. better-auth's impersonation sets it from the caller it resolves, after `mapSession`. A function span records `pikku.impersonated` (boolean `true`) and `pikku.impersonator.id` when it opens (and again just before the function body, for a session a middleware sets later), and a log line written inside the span carries them too; a session that is not impersonated has neither. `Span` gains an optional `removeAttribute`; `PikkuSessionService.set` never stores `impersonated`; the OTLP logger drops logged fields named like its context attributes.
- Updated dependencies [681b92b]
- Updated dependencies [5679af0]
- Updated dependencies [3b07a5b]
- Updated dependencies [4c2f5c4]
- Updated dependencies [cc1735d]
- Updated dependencies [be8a952]
- Updated dependencies [e825b1a]
- Updated dependencies [36d5004]
- Updated dependencies [5d1ce7a]
  - @pikku/core@0.12.158

## 0.12.64

### Patch Changes

- 3099125: The workflow-run, agent-thread, webhook-delivery and virtual-user read functions move from `@pikku/addon-console` to `@pikku/addon-admin`, because a deployed stage has those and no console. Call them as `admin:getWorkflowRuns`, `admin:getAgentThreads` and so on, under the new `admin:workflows`, `admin:agents`, `admin:webhooks:deliveries` and `admin:virtualUsers` scopes. `scaffold.console` no longer generates `/workflow-run/:runId/stream`; the new `scaffold.admin` generates the `@pikku/addon-admin` wiring and that route as `ref('admin:streamWorkflowRun')`. `startVirtualUserRun` and `setVirtualUserSchedule` stay in the console because they read the project's meta from disk. `@pikku/better-auth`'s copy of the admin scope tree catches up with the new scopes and the earlier schedules, queues and webhooks
- 2e4e7ab: A function requiring a live scope now runs its permissions, body and nested calls on the freshly resolved scopes, not only its scope check. better-auth reads the session secret only when the scopes cache is used, and skips the cache cookie when a snapshot would not fit in one.
- Updated dependencies [be90d6c]
- Updated dependencies [2e4e7ab]
- Updated dependencies [54173f6]
- Updated dependencies [1be4b68]
  - @pikku/core@0.12.154

## 0.12.63

### Patch Changes

- 942c8ba: Scopes can be declared `live` on any node of a `defineScope` tree (inherited by descendants, `live: false` opts a child out). The compiler flags every function that requires a live scope (a wildcard counts as its node) with `liveScopes` in its generated meta, and the runner re-reads that session's scopes from the `ScopeService` before checking them. The better-auth session middlewares take `scopesTtlSeconds` (default 0, unchanged: read on every request); above 0 a resolved scope snapshot is kept in a signed `pikku_scopes` cookie and trusted until it ages out. Scopes set by `mapSession`/`mapKey` are never replaced.
- Updated dependencies [daca7c7]
- Updated dependencies [0e75982]
- Updated dependencies [2a90c35]
- Updated dependencies [2121973]
- Updated dependencies [942c8ba]
- Updated dependencies [fa8c796]
  - @pikku/core@0.12.153

## 0.12.62

### Patch Changes

- 1a5b741: Document how a function invites a user. `pikku doc pikkuBetterAuth` now says functions reach the instance as `services.auth`, explains inviting with `createAuthUser` then `sendAuthUserSignInLink` (mailed through the app's own `sendMagicLink`), and shows a second example, `betterAuthInvite`. The TSDoc on `sendAuthUserSignInLink` is corrected: the magic-link plugin does not refuse an unknown address when sending, only when the link is clicked. The docs also name the pitfalls: a call from a function needs `baseURL` configured, `callbackURL` must be a path or a trusted origin, and the five-minute default expiry is too short for an invite.

## 0.12.61

### Patch Changes

- 6108fac: Providers signed in through the OAuth proxy only accept redirect sign-in; ID-token sign-in is disabled for them, and a oneTap plugin that would check tokens against the proxy's client id is rejected at configuration time.
- Updated dependencies [6108fac]
  - @pikku/core@0.12.149

## 0.12.60

### Patch Changes

- b86450a: Adds `@pikku/better-auth/client`, the browser side of Better Auth that every app used to copy: `createBetterAuthApp` returns the sign-in, sign-up, Google, password reset and sign-out calls, the session cookie refresh and the `requireAuthentication` / `redirectIfAuthenticated` route gates, parameterised by `apiUrl`, paths and the session fetcher. Adds `@pikku/better-auth/vite`, whose `crossSiteSession` plugin relays the session cookie through localStorage in third-party-cookie-blocking browsers during dev; its header names come from `cross-site-cookies.ts` so client and server cannot disagree. `vite` is an optional peer dependency.

## 0.12.59

### Patch Changes

- 3a543d8: `betterAuthOAuthAccessToken` resolves the session from an OAuth access token on `Authorization: Bearer`, verified locally against the authorization server's JWKS. An MCP client that signed in through better-auth's `oauthProvider` can now call the app's `/mcp` and RPCs as that user.
- Updated dependencies [679068f]
  - @pikku/core@0.12.145

## 0.12.58

### Patch Changes

- 424072d: Under `pikku dev`, signing in as a virtual user now grants the roles and app scope its `defineVirtualUsers` declaration names. Pass the app's `scopeService` to `pikkuVirtualUser({ scopeService })` (the starter template does); each sign-in grants what the account is missing and never revokes. A deployed stage still grants nothing on sign-in and leaves it to `provisionVirtualUsers`. Apps no longer have to seed a virtual user's roles by hand for local development.

## 0.12.57

### Patch Changes

- 65682fc: `@pikku/better-auth/constants` exports the provider and plugin registries, OAuth proxy ids and virtual-user env names without loading the better-auth library. The CLI reads them from there, so it no longer loads better-auth on every command: `pikku --help` 0.53s → 0.43s.
- c702ed6: Harden `@pikku/better-auth` for 0.13.

  **Breaking:**

  - `SessionStore` and `InMemorySessionStore` are renamed to `AuthSessionStorage` and `InMemoryAuthSessionStorage`, so they no longer clash with `@pikku/core`'s unrelated `SessionStore`. The interface is now better-auth 1.7's `SecondaryStorage` contract and adds `getAndDelete` and `increment`, so a custom implementation must provide both. `inMemorySessionStore()` and `prefixedSessionStore()` keep their names, and the in-memory store can be passed directly as `secondaryStorage`.
  - `pikkuDelegatedAuth` no longer links an upstream identity to an existing local user with the same email unless you set `linkExistingUsersByEmail`. With `'non-admins'` it refuses anyone holding an `admin` or `pikku:console` scope, and links nobody when there is no ScopeService. With `'all'` it links anyone.

  **Fixes:**

  - The package no longer imports `@better-auth/core` or `@better-auth/utils`, which were only devDependencies. Under pnpm, isolated bun or Yarn PnP, `import '@pikku/better-auth'` used to fail at load time.
  - The tarball ships only `dist`, `README.md` and `LICENSE`. The build clears `dist` and the tsbuildinfo first, so modules that were removed (fabric and the old virtual-user modules) can no longer ship. Adds a `types` export condition.
  - `betterAuthStoreSession` now shares its session handling with the other two middlewares. It never overwrites a session that an earlier middleware set. It stands down when an addon's scope withholds the auth secret. It reads relayed cross-site cookies and reports an impersonation header that nothing is configured to honour. It also accepts storages that return parsed objects, treats a malformed `expiresAt` as expired, and takes a `cookiePrefix`.
  - `betterAuthStatelessSession` recognises `jwe` and `jwt` cookie-cache strategies from the cookie's shape, and takes `cookiePrefix` and `cookieCache: { strategy, version, jwt }`. `pikkuBetterAuth` logs an error at startup when these disagree with the auth config.
  - `PIKKU_DEV_VIRTUAL_USER_SIGN_IN` is ignored under `NODE_ENV=production`.
  - The singleton-credential platform user is now found by its reserved email (`PLATFORM_USER_EMAIL`, `findPlatformUserId`). Under `generateId: 'uuid' | 'serial'`, every link used to create another Platform user.
  - `findPlatformUserId` no longer accepts whoever holds `platform@pikku.internal`. The platform user is created on first link, so until then anyone could sign up with that address by email and password and would have owned every singleton credential. A user with a password account there now throws the new `ReservedPlatformEmailError`, the link endpoint answers `409 PLATFORM_USER_RESERVED`, and `findPlatformUserId` needs `findAccounts` on the adapter it is given (better-auth's `internalAdapter` has it).
  - `betterAuthStatelessSession` also reports a `cookieCache.version` that differs from the auth config's, which used to reject every cookie without a log line.
  - `getAuthSession(factory, …)` builds the singleton services and the auth instance once, not once per call. The cache is weak at every level, so builders the caller drops are not kept alive.
  - The option types that appear in public signatures are now exported. Unneeded `as any` casts are removed, and TSDoc is added to every export.

- 674af8a: Bump every external dependency to its latest minor or patch release.
- 40855aa: Remove dev quick login. The `${basePath}/dev/quick-login` route, the `PIKKU_DEV_QUICK_LOGIN` flag that `pikku dev` and `pikku serve` set by default, and the `admin@pikku.dev` account it created are gone, and `createAuthHandler` now forwards every request to better-auth. Nothing in this repository called the route. Sign in through your normal sign-in, or `virtualUser()` under `pikku dev`. An `admin@pikku.dev` user already in a dev database is left as it is.
- a88391a: **Breaking:** `setSession` now means the same in middleware as in a function body (#1451). It marks the session changed — so `authCookie` re-issues the cookie on the way out — and writes the session store under the session's `userId`. Until now a middleware's `setSession` only set the session for the request, under the same name and type.

  Middleware that works out who the caller is from a credential it was handed (a cookie, a bearer token, an API key) should call the new `setInitialSession` instead. It sets the session the function sees without marking it changed or writing anything:

  ```diff
  -const apiKeyAuth = pikkuMiddleware(async ({ db }, { http, setSession, session }, next) => {
  +const apiKeyAuth = pikkuMiddleware(async ({ db }, { http, setInitialSession, session }, next) => {
     if (session) return next()
     const row = await db.findKey(http?.request?.header('x-api-key'))
  -  if (row) await setSession?.({ userId: row.userId })
  +  if (row) setInitialSession?.({ userId: row.userId })
     return next()
   })
  ```

  Left on `setSession`, such a middleware re-issues the auth cookie and writes the session store on every request. Middleware that genuinely signs someone in keeps `setSession`, and now persists. `clearSession` is on the middleware wire too.

  `authCookie`, `authBearer`, `authAPIKey`, `pikkuRemoteAuthMiddleware`, `addonScopeCap`, the better-auth session middleware and the CLI's studio and virtual-user sessions all use `setInitialSession`. `SessionService.set` stores a session under its own `userId` when no user was resolved yet, so a sign-in is persisted rather than dropped, and the function runner reads a middleware-set session from the session service explicitly rather than through the order `freezeInitial` happens to run in.

- Updated dependencies [3a9c9d8]
- Updated dependencies [dc952a8]
- Updated dependencies [7e44a0c]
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
- Updated dependencies [19895c4]
- Updated dependencies [a88391a]
- Updated dependencies [3df9013]
  - @pikku/core@0.12.144
  - @pikku/jose@0.12.10

## 0.12.56

### Patch Changes

- fdcc821: Fabric is gone from the open toolchain. The previous names are removed with no aliases.

  The CLI group is `pikku cloud …` and the export is `@pikku/cli/cloud`. The project link is the `cloud` key of `pikku.config.json` (`cloud.projectId`), the CLI keeps its local state in `~/.pikkustudio` (run `pikku cloud login` again), and the project config file is `pikkustudio.config.json`.

  Every environment variable drops the `FABRIC_` prefix for `PIKKUSTUDIO_` with the same suffix: `PIKKUSTUDIO_API_URL`, `PIKKUSTUDIO_PROJECT_ID`, `PIKKUSTUDIO_TOKEN`, `PIKKUSTUDIO_OPERATOR_TOKEN`, `PIKKUSTUDIO_AUTH_PUBLIC_KEY`, `PIKKUSTUDIO_STAGE_ID` and the rest. Rename them wherever you set them.

  Wire ids: the operator sign-in route is `/sign-in/cloud`, the plugin and mode literal is `'cloud'`, the Better Auth plugin is `pikkuCloud`, its session field is `pikkustudioadmin`, and the signature header is `x-cloud-sig`. The cloud API calls are `getCloudLogs`, `getCloudLogsByStageKind`, `cloudCliProjects`, `cloudCliDeployments`, `providedByCloud` and `recordCloudAnalyticsEvents`. Addon packages are `@pikkustudio/*`, scaffolded files live under `scaffold/cloud` and `__cloud_*__`, and the API hosts are the `pikkustudio.app` and `pikkustudio.dev` domains.

  `pikku skills install --fabric` is `--cloud`, the install group is `cloud`, and the skills are `pikku-cloud`, `pikku-cloud-debug`, `pikku-admin-to-cloud` and `pikku-blueprint-to-cloud`.

  The stale analytics forwarder copies are removed from the online-shop example and the starter template.

  The sealed-box salt stays `pikkufabric/sealed-box/v1`: it is a cryptographic constant that already-sealed secrets depend on.

- 33b102d: Virtual users now have one name everywhere. The id column of `virtual_user_run` and `virtual_user_schedule` is `virtual_user_id` (a migration renames it in place), the CLI group is `pikku virtual-user …`, and the declarations and imports live under `@pikku/core/virtual-user`. The previous names are removed with no aliases.

  The default virtual user email domain is now `virtualuser.invalid`: apps that rely on the default domain get new accounts at the next provisioning (`pikku virtual-user sync`, deploy, or `pikku dev` start), and the old rows stay unused.

  The sign-in surface carries the same name. The route is `/sign-in/virtual-user`, the environment variables are `PIKKU_ALLOW_VIRTUAL_USER_SIGN_IN` and the `PIKKU_DEV_VIRTUAL_USER_SIGN_IN` / `VITE_*` equivalents, the Better Auth plugin is `pikkuVirtualUser`, the scenario step option and wire member are `virtualUser` and `virtualUsers`, and the Better Auth user flag column is `virtual_user`. Rename the environment variables wherever you set them, and add a migration that renames the flag column on the `user` table. Nothing is aliased.

  The conversation runner is now `@pikku/core/virtual-user/conversation`, replacing the old `-flow` subpath. Update the import; the old subpath is gone.

- a084c3b: Virtual users sign themselves in. A scheduled run signs in from inside the app through a server-only Better Auth endpoint, then drives the app over HTTP with the cookie. Outside callers (`pikku dev`, `pikku scenario run`, `pikku virtual-user run` and `rpc`, `pikku pages screenshot --as`, the Playwright provider) present one signed, short-lived, single-use EdDSA statement, which the app checks against `VIRTUAL_USER_VERIFY_KEY`; `pikku dev` generates the key pair, and a deployed stage's deployer holds `VIRTUAL_USER_SIGNING_KEY`. `@pikku/jose` gains `JoseVirtualUserStatementVerifier` and `@pikku/better-auth` takes `verifyKey`. Removed with no aliases: the operator token and `OperatorSignIn`, derived per-virtual-user secrets, `SCENARIO_VIRTUAL_USER_SECRET`, `PIKKU_VIRTUAL_USER_SECRETS`, `pikku virtual-user secret`, and `wireVirtualUserSignIn`. In production neither sign-in endpoint is registered.

  The scenario cookie jar moved to `services` and `createCookieJar` is exported from `@pikku/core/virtual-user`, which removes the wire-to-wire import cycles; `VirtualUserSignIn.headers` is now optional.

  Migration for apps: pass `verifyKey: await variables.get('VIRTUAL_USER_VERIFY_KEY')` to `pikkuVirtualUser` instead of `secret`, declare that variable as optional, delete any `SCENARIO_VIRTUAL_USER_SECRET` secret and any `wireVirtualUserSignIn` call, and stop passing `secret` or `operator` to `createHttpVirtualUsers`. A stage that must run scenarios still opts in with `PIKKU_ALLOW_VIRTUAL_USER_SIGN_IN`.

- Updated dependencies [fdcc821]
- Updated dependencies [33b102d]
- Updated dependencies [6a25c70]
- Updated dependencies [a084c3b]
  - @pikku/core@0.12.142
  - @pikku/jose@0.12.9

## 0.12.55

### Patch Changes

- 39dc189: Breaking: `pikkuFabric` and its `FabricPluginOptions` type are removed from `@pikku/better-auth`, along with the deprecated `fabric` registry entry. An app whose `auth.ts` still imports `pikkuFabric` fails to build on this version; remove the plugin, `FABRIC_AUTH_PUBLIC_KEY` and `FABRIC_STAGE_ID` from it, since Fabric now serves the operator sign-in route itself. The default impersonation gate admits only callers holding `admin:impersonate`, and `pikkuDelegatedAuth` refuses only actor rows. Added: `provisionPersonas` and its option, result and services types are exported, and its services need only an auth getter resolving `$context`. `@pikku/addon-admin` treats any truthy `fabric` marker as a non-person. The auth skill drops the `pikkuFabric` documentation.
- Updated dependencies [f396538]
  - @pikku/core@0.12.140

## 0.12.54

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

- d75a23d: Await previously un-awaited promises (session setters, channel sends, schema compile, trigger and CLI renderer calls) and handle rejections in fire-and-forget timers and signal handlers, found by type-aware `no-floating-promises` / `no-misused-promises`.
- Updated dependencies [6f11bb5]
- Updated dependencies [0c67e33]
- Updated dependencies [15c4968]
- Updated dependencies [d75a23d]
- Updated dependencies [9b12c8a]
  - @pikku/core@0.12.138

## 0.12.53

### Patch Changes

- 1b7268b: The OAuth proxy accepts 30 better-auth providers instead of only Google and GitHub, and `cloudflare` and `paybin` join the provider registry.

## 0.12.52

### Patch Changes

- 65b0ba8: The OAuth proxy is now switched on by `OAUTH_PROXY_URL` and `OAUTH_PROXY_PROVIDERS`, not by `OAUTH_PROXY_SECRET`. `pikku db generate` loads the auth factory with a stub that answers every secret read with a made-up value, so a secret alone looked like a half-configured proxy and failed the command with "OAuth proxy is partly configured". A secret with no variables is now ignored; variables without the secret still fail at start and name it.
- 8ac25a8: An OAuth2 credential can set `scopeSeparator` for a provider that wants scopes joined by something other than a space (Twist wants a comma). A credential with no scopes already sent no `scope` parameter; that is now tested.
- Updated dependencies [d327fa5]
- Updated dependencies [942ebdd]
- Updated dependencies [8ac25a8]
- Updated dependencies [6606777]
  - @pikku/core@0.12.132

## 0.12.51

### Patch Changes

- d8369d8: `pikkuBetterAuth` now signs users in through a host's OAuth proxy when the stage carries `OAUTH_PROXY_SECRET`, `OAUTH_PROXY_URL` and `OAUTH_PROXY_PROVIDERS` (plus the `GOOGLE_OAUTH` / `GITHUB_OAUTH` client id for each listed provider, and an optional `OAUTH_PROXY_KEY_ID`). With none of them set nothing changes. With only some set, the app fails at start naming what is missing. A provider the app also configures itself is an error rather than an override. `pikku` now declares these as optional secrets and variables so a stage that has none of them still deploys.
- Updated dependencies [58cccc1]
- Updated dependencies [a26c60e]
  - @pikku/core@0.12.131

## 0.12.50

### Patch Changes

- 698c7af: The "Sign in as …" switcher no longer puts a credential in the frontend bundle. It lists personas from `GET /auth/sign-in/personas` and signs in by persona id through `POST /auth/sign-in/persona`; `pikkuActor({ personaSignIn })` serves both, so the app writes no listing function.

  **Breaking (`@pikku/react`, `@pikku/mantine`):** `useDevActors` and `<DevActorSwitcher>` now take `{ apiUrl, app?, onSignedIn }`. The `actors` and `secrets` props are gone, and so are `parseDevActors`, `parseDevActorSecrets`, `signInAsActor` and `DevActorSecrets`. Actors are keyed by `id`, so `signInAs` takes an id and `pendingEmail` is now `pendingId`. `signInAsPersona({ apiUrl, id })` replaces `signInAsActor`, and `listDevActors({ apiUrl, app })` fetches the list, for callers outside React.

  `@pikku/better-auth`: `personaSignIn` now also serves `GET /sign-in/personas?app=`, listing exactly the personas `/sign-in/persona` accepts (narrowed to `app` when it declares its own), or none when the gate is shut. `allowed` is now optional: pass `personaSignIn: { personas, featureFlags }` and both endpoints are open under `pikku dev`, and on a deployed stage only with `allowSignIn` opted in and the `devSwitcher` flag on. `devSwitcherOn(featureFlags, optIn)` exports that same check.

  `pikku dev` no longer mints `VITE_DEV_ACTOR_SECRETS`. The `app-missing-actor-quick-login-*` hint from `pikku fabric validate` now describes the persona-endpoint setup, and the check also accepts `signInAsPersona(` and `/auth/sign-in/persona`.

- Updated dependencies [dfcd351]
- Updated dependencies [cf40182]
- Updated dependencies [5bce779]
- Updated dependencies [5bce779]
  - @pikku/core@0.12.130

## 0.12.49

### Patch Changes

- 658f047: A declared webhook source is a registered one. `reconcileTriggerSources` sets up every declared source with its provider (check, then setup where missing or drifted) and `teardownTriggerSources` removes named ones, recording what was registered in a `TriggerSourceStore` (in-memory, or `KyselyTriggerSourceStore` on `pikku_trigger_source`). The admin addon exposes list, reconcile, teardown and forget under the new `admin:triggers` scopes.
- Updated dependencies [658f047]
- Updated dependencies [de63ab2]
- Updated dependencies [658f047]
- Updated dependencies [658f047]
- Updated dependencies [658f047]
- Updated dependencies [658f047]
  - @pikku/core@0.12.128

## 0.12.48

### Patch Changes

- e54ae19: `pikkuActor` takes an optional `personaSignIn: { personas, allowed }`, which serves `POST /sign-in/persona { id }`: it signs in as a declared, runnable persona without the caller presenting a credential, so a "Sign in as" switcher on a deployed preview never ships an actor secret to the browser. `allowed` is asked on every call, and the actor sign-in gate still applies.
- Updated dependencies [3511717]
- Updated dependencies [3511717]
  - @pikku/core@0.12.122

## 0.12.47

### Patch Changes

- 2f317d0: The `actor` plugin can store upstream credentials for each actor at sign-in. Pass `credentials: { names, store }` and a persona signs in carrying `ACTOR_CREDENTIAL_<PERSONA>_<NAME>` from the environment, stored through `credentialService.set` — so scenarios reach addons that call a third-party API as that persona.
- 0210e96: Review fixes for the OpenAPI addon onboarding:

  - A delegated sign-in whose email the upstream did not return, including a login typed as an email, never links to an existing user. An authenticator that omits `syntheticEmail` counts as synthetic.
  - `pikkuActor` credentials take an optional `remove`, which drops a credential the environment no longer sets. The actor log line names the user id, not the email.
  - Basic credentials are UTF-8 encoded, and a Swagger 2 `application` OAuth flow keeps its token URL.
  - `pikku new addon` writes a `file:` path relative to each package when the app is not a workspace, and reports an auth.ts factory it cannot edit instead of half-wiring it.
  - The inspector reads an addon from the package that declares it before the root.
  - The dev credentials key file is created exclusively, so two `pikku dev` processes agree on one key.

- 5442d94: `POST /sign-in/delegated` accepts `login` or `username` as well as `email`, and passes the identifier to `authenticate` as `credentials.login`. `email` still works as before. An identity marked `syntheticEmail` (a made-up address for an upstream user with no email) never attaches to an existing user row.
- Updated dependencies [e84abd0]
  - @pikku/core@0.12.121

## 0.12.46

### Patch Changes

- 67c707a: The stateless session cookie's lifetime is now declared by the CLI and read by the framework, so an app needs no code of its own to get a session that outlives five minutes.

  The previous fix stopped `betterAuthStatelessSession` leaving the cookie on better-auth's 300-second default, but it hardcoded one day. An app that wanted a different lifetime — and it is a real decision, because the lifetime is also the longest a ban or a revoked session can go unnoticed — had to declare a variable, read it, and thread it into its own `betterAuth({ session: { cookieCache } })`. That was the same three edits in every app, which is the shape of something the framework should be doing.

  Now:

  - **`@pikku/cli`** emits a `SESSION_COOKIE_CACHE_MAX_AGE` variable into `auth-secrets.gen.ts`, on the `cookieCache` branch that already decides whether to split the stateless middleware out. Only that branch: under the stateful middleware the cookie cache genuinely is a cache in front of the database, and a short life there is the correct trade rather than a bug. It is optional, so a deployment that never sets it stays valid.

    The generated schema is `z.string().default('86400')` rather than a coerced number, because `TypedVariablesService` returns a stored host value **unparsed** and runs the declared schema only to resolve a default. A `z.coerce.number()` would never fire on a real value and would only mislead whoever read it.

  - **`@pikku/better-auth`** reads that variable when it applies the default, coercing and range-checking it there. A value that is not a positive number of seconds is logged and ignored rather than honoured — a typo should not expire the cookie instantly. An app generated before the CLI emitted the declaration has no such variable, which is the ordinary case and not an error: the one-day default simply stands.

    Insert-not-upsert still holds, and now holds against the variable too. An explicit `session.cookieCache.maxAge` in the app's own config is the author's decision and beats a stage binding.

  - **`@pikku/cli`** also generates `useSession` into the react-query hooks file. An app wants the session anyway, and the same query heals the cookie for free: when `session_data` ages out, better-auth's cookie-cache branch bails on the stale payload and falls through to the database, reading the session from the still-valid `session_token` and minting a fresh cookie on the way out. `refetchInterval` and `refetchOnWindowFocus` are react-query's; there is no refresh loop beside them.

    It deliberately does not pass `disableCookieCache`. That would make every refetch a database read — the exact cost the cookie cache exists to avoid — to re-mint a cookie with most of its life left. better-auth's own sliding renewal (`session.cookieCache.refreshCache`) is not an option either: it is force-disabled whenever a database is configured, and where it does apply it re-signs the cached blob without reading the database, so a banned user's cookie would renew forever.

  The upshot for an app: `pikku gen`, use `useSession()` where it wants the signed-in user, and delete any hand-rolled equivalent. The app's `betterAuth` config needs no `maxAge`.

- Updated dependencies [e85f07e]
  - @pikku/core@0.12.119

## 0.12.45

### Patch Changes

- 4bb7200: `betterAuthStatelessSession` no longer leaves the session cookie on better-auth's 300-second default, which signed every user out five minutes after they logged in.

  The middleware verifies the signed `session_data` cookie with the secret alone — no `services.auth()`, no database. That is the point of it, but it also means the cookie is the only thing authenticating a request, and better-auth's unset-`maxAge` default of 300 seconds stops being a cache expiry and becomes a hard session limit. Nothing rewrites the cookie in between, because a pikku app talks to its own RPCs and never calls `/api/auth/*` again after sign-in. Five minutes in, every RPC answered 403 while the user's `session_token` was still good for a week — and because the failure is a 403 rather than a 401, a persona run watching for a 401 could not recover either (see the `HttpPersona` re-login note in `@pikku/core`, which treated the symptom).

  `pikkuBetterAuth` now gives the cookie a day when, and only when, the app did not choose a lifetime itself. It is an insert, never an upsert: the check reads the app's own options object, so an explicit `maxAge` — including a short one, including an explicit `300` — is the author's decision and is left exactly as written. The default is also scoped to the configuration that needs it. Under the stateful middleware the cookie cache really is a cache in front of the database and a short life is the correct trade, so nothing changes there.

  Pick your own with `session: { cookieCache: { enabled: true, maxAge: <seconds> } }`. It is worth choosing deliberately: under the stateless middleware that value is the longest a ban or a revoked session can go unnoticed, so it trades revocation latency against database reads. It is not the session length, which stays `session.expiresIn`.

## 0.12.44

### Patch Changes

- cb8f57e: The session middlewares stand down instead of throwing when the thing they need is not theirs to read, and no longer overwrite a session another middleware already resolved.

  Two failures showed up once global middleware started reaching addon dispatches, which is exactly when this middleware began running in places it was never meant to authenticate:

  - A wiring in a scoped namespace runs with a `ScopedSecretService`, and an addon's namespace is deliberately not granted the host application's `BETTER_AUTH_SECRET`. Asking for it threw `Access denied to secret key: BETTER_AUTH_SECRET`, which surfaced to the caller as a failed tool call. That is the normal state for an addon, not a fault, so the new `isSecretForbidden` predicate recognises it and the middleware skips quietly — letting a bearer-token middleware further down the chain do the authenticating. `isSecretNotFound` still logs, because a missing secret in the root namespace really is a misconfiguration.
  - The middleware read `session` off its wire props to decide whether someone had already authenticated. That value is a snapshot taken when the props were built, so it stays `undefined` for the whole chain however many middlewares resolve a session in the meantime — and this one would redo its own cookie lookup over an already-authenticated request and overwrite the result. It now consults the live `getSession()` as well.

  A genuine failure — the secret store being unreachable, for instance — still rejects.

  `betterAuthSession` had the same problem one service along: an addon builds its own singleton services and is deliberately not handed the host application's better-auth instance, so every addon dispatch failed with `services.auth is not a function` and the caller saw a failed tool call. It now skips when no `auth` service is in scope, for the same reason and with the same outcome.

- 6db6a14: A wiring can now decide whether an addon's credential is per-user or deployment-wide

  `wireAddon`'s `credentialOverrides` takes an object as well as a rename string:

  ```ts
  wireAddon({
    name: 'gmail',
    package: '@pikku/addon-gmail',
    credentialOverrides: {
      gmailOAuth: { mode: 'wire' }, // each user connects their own
      calendarOAuth: { name: 'CAL', mode: 'singleton' },
    },
  })
  ```

  An addon author declares a default with `defineCredential`; the deployment decides, so one addon serves both a per-user product and a single team account.

  The wire credential service now resolves each credential by what it _is_ rather than by what a lookup returned: `wire` reads only the user's value, `singleton` reads the deployment's. A per-user credential can no longer pick up a platform-level value because the user has not connected — which, before, would have quietly run someone's request against the deployment's own account.

  A credential is never read from the secret vault. The wire credential service no longer takes a `SecretService` at all, so the only way a credential arrives is the one its mode names — the user's own value, or the deployment's.

  Modes are resolved at generation time into the credentials meta, so the console's connect flow reflects the wiring rather than the addon's default.

  Two credentials that resolve to one name are rejected unless they agree on the mode. Generation writes a single metadata entry per name, so a `wire` credential aliased onto a `singleton` one used to take whichever wiring was read last — a per-user credential served from the deployment's own account, or a deployment credential handed out per user. The inspector reports the collision against both wirings by name, and `buildCredentialResolutions` refuses it at runtime too.

  A mode-only override is checked against the credential it names. `{ mode: 'wire' }` renames nothing, so nothing was validated: an override naming a credential that does not exist was dropped in silence and the credential kept the mode its author declared.

  A credential the wiring resolves as `singleton` is no longer read out of the user's own store. Per-user values are imported first and a name already present is left alone, so a value stored under a singleton's name — from an earlier wiring, or a connect flow since rewired — decided what the deployment's own slot resolved to. It is now skipped by mode, the same way a `wire` credential is kept away from the deployment's value.

  The project's own credentials are registered into pikku state from the generated credentials file, so `wire.getCredential` resolves an app-level singleton the same way it resolves an addon's.

  `pikku new addon` no longer requires a `pikku.config.json` in the working directory. Scaffolding an addon is something you do before a project config exists, so the command now reads one when it is there and falls back to the working directory when it is not.

  An addon's `pikkuAddonWireServices` factory now declares the same service contract its singleton factory does: what it destructures off the parent's bag is required, and what it returns is built by the addon. Before, a service an addon built per wire was demanded from the consumer, and a wire-only addon declared no contract at all. A nested callback that names its own parameter after the factory's is no longer read as the factory's own: what it destructured went onto the addon's contract, so a consumer was asked for a service the addon never wanted from them.

  An OAuth2 credential now implies its app secret, so nobody hand-writes one. The client id and secret an OAuth app needs is the same shape every time — `OAuth2AppCredential`, which is what the runtime already reads it as — so the inspector registers a secret for each credential's `appCredentialSecretId`. A hand-written `defineSecret` covering that id still wins, so an author who wants their own description or `docsUrl` keeps it. The derived secret is optional, matching what every hand-written declaration chose: an addon that also authenticates by API key must still deploy without an OAuth app configured.

  `optional` now means a secret is not reported as missing. `getMissing()` filtered on "not configured" alone, so a secret whose declaration said absence was supported still showed up on the list of things a deployment had to go and supply — burying the ones that genuinely were. `getAllStatus()` still reports it, flagged `optional`.

  An OAuth2 secret carries its declaration's `optional` through code generation, to the app credential and to the token store alike: nobody connects without the client id and secret, so a deployment allowed to omit the app is never asked for its tokens either. That branch never looked at the flag before.

  `credentialOAuthProviders` treats an app secret that resolves `undefined` as unconfigured. An optional secret resolves rather than throws, so the absence arrived past the `catch` that was meant to skip the provider — and `.reveal()` on it threw a `TypeError` that took every `getSession` down with it, which is the exact failure that code exists to prevent.

- Updated dependencies [cb8f57e]
- Updated dependencies [cb8f57e]
- Updated dependencies [6db6a14]
  - @pikku/core@0.12.114

## 0.12.43

### Patch Changes

- dfd7019: better-auth moves to 1.7.5

  The internal adapter renamed `findAccountByProviderId(accountId, providerId)` to
  `findAccountByKey({ providerId, accountId })`, `createUser` now takes the
  provisioning source as a second argument, and `generateState` takes its link
  target by name rather than by position. The actor, fabric and delegated plugins
  each name themselves as the provisioning method, so an app's `validateUserInfo`
  hook can tell which one created a user.

  `get-access-token` and `unlink-account` also changed their body to a strict
  schema selecting the account by its own row id rather than by provider name, so
  `BetterAuthCredentialService` resolves the row through the internal adapter
  before asking for a token — which also means an unlinked provider is answered
  without a round trip.

- dfd7019: An MCP tool reads the claims its host verified

  `PikkuHTTP` gains an `authInfo` of the new `PikkuHTTPAuthInfo`: the token,
  client and scopes a transport that already verified a bearer token hands on.
  It is strictly pass-through — nothing in pikku derives it from a request's own
  headers, because verifying a token is the host's job. A function could always
  read the `Authorization` header itself; what this adds is what the raw header
  cannot carry.

  `PikkuMCPServer`'s server factory now carries the SDK's `authInfo` onto the
  wire beside the request, so the `authInfo` a host passes to
  `createFetchHandler` reaches the tool rather than stopping at the SDK.

  `pikkuCredentialOAuth` also names itself when it provisions the platform user.
  Every other pikku plugin passes a source to `internalAdapter.createUser`, and
  better-auth refuses a `user.validateUserInfo` gate that is handed none — so an
  app with that hook configured could not link a singleton credential at all.

- Updated dependencies [c842054]
- Updated dependencies [dfd7019]
- Updated dependencies [dfd7019]
- Updated dependencies [9b978e7]
- Updated dependencies [1469e73]
  - @pikku/core@0.12.113

## 0.12.42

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

## 0.12.41

### Patch Changes

- 828b5b5: Dev quick login now grants `pikku:console` alongside `admin`, so the dev admin can actually open the console. The two are separate scope trees, and the console's gate checks the one quick login was not granting.

## 0.12.40

### Patch Changes

- 4c7a1b5: Run the monorepo's own scripts through bun instead of yarn. What moves is the
  package manager each package's `prepublishOnly` and build scripts invoke, plus
  the two manifest fixes bun needs to resolve the tree: `uWebSockets.js` is
  declared with an explicit `github:` specifier, and `@pikku/uws-handler` marks
  its `uWebSockets.js` peer optional so a bun install of a consumer that brings
  its own uWS app does not try to fetch it from the registry.

  Three published behaviours change, all of them cases where an isolated
  `node_modules` or bun as the runtime had been papered over by yarn's hoisting:

  - `@pikku/migrator-sql` turns foreign keys on when it opens a sqlite database
    through bun. `node:sqlite` enforces them by default and `bun:sqlite` does not,
    which silently turned every `ON DELETE CASCADE` into a no-op under
    `bunx --bun pikku`.
  - `@pikku/cli` resolves a deploy provider against the project being deployed
    rather than against wherever the CLI itself is installed, which is what its
    own "is not installed" error asks the user to arrange.
  - `@pikku/cli` treats a specifier a runtime hands straight back — bun does this
    for the modules it implements itself — as not resolved from the project, so
    it falls back rather than loading the runtime's own copy.

- 9d7a96d: Deprioritise the generated session middleware instead of skipping it

  Two session middlewares were reconciled by having the CLI inspect the app for
  its own `betterAuthSession` / `betterAuthStatelessSession` registration and then
  generate nothing (pikkujs/pikku#754). That silently dropped everything emitted
  alongside — including the `PIKKU_CONSOLE_TOKEN` bearer, so an app that
  customized `mapSession` answered `MissingScopeError` on every `console:*` RPC.

  All three session middlewares now take a `priority`, and the CLI generates its
  registration at `lowest`. An app's own registration defaults to `medium`, so it
  resolves the session first and the generated one short-circuits on its existing
  `if (session) next()`. Nothing is detected and nothing is skipped;
  `state.auth.userStatelessSession` and `state.auth.hasUserSessionMiddleware` are
  gone.

  `betterAuthSession`, `betterAuthStatelessSession` and the session store now also
  carry the organization plugin's `activeOrganizationId` onto `session.orgId`
  without a `mapSession`, and `impersonation.loadUser` defaults to better-auth's
  own `findUserById` — the two things an app most often wrote a whole `mapSession`
  for.

- Updated dependencies [4c7a1b5]
  - @pikku/core@0.12.108

## 0.12.39

### Patch Changes

- 551c173: Invite a user instead of choosing a password for them. `admin:createUser` no longer requires a password — an account created without one has no credential row, so it cannot be signed into — and a new `admin:sendSignInLink` mails that user a magic link. With `magicLink({ disableSignUp: true })` a link only ever admits an email that already has a user row, which makes sending one the invitation. The console's create panel sends the link by default (forced when no password is set) and the row menu can send another, both gated on `admin:users:create`.

## 0.12.38

### Patch Changes

- 70eeede: Let the actor gate take the opt-in from the caller, not only `process.env`.

  `resolveActorSignIn()` read `PIKKU_ALLOW_ACTOR_SIGN_IN` off the environment and
  nowhere else, which quietly excluded the runtime most stages deploy to. A
  Cloudflare Worker has no populated `process.env`: bindings reach user code
  through the variables service, and workerd mirrors them into `process.env` only
  under `nodejs_compat_populate_process_env`, default for compatibility dates from
  2025-04-01. A deployment that pushed the opt-in as a binding — the only shape a
  Worker takes — therefore configured a stage whose gate could never see it, and
  `/sign-in/actor` answered `Actor sign-in is disabled outside \`pikku dev\`` with
  the value sitting right there on the script.

  `pikkuActor` now accepts `allowSignIn`, and `resolveActorSignIn(optIn?)` prefers
  it over the environment. Such a stage passes
  `await variables.get(ACTOR_SIGN_IN_OPT_IN_ENV)`, beside the secret it already
  reads there. Everything the gate decided before, it decides identically: only
  `passwordless-actor-sign-in` opens it, any other value is a logged near miss
  whose text still never reproduces what it was given, and provisioning stays a
  separate power held by `pikku dev` alone.

  The value is passed, never a boolean, and never baked in: what opens the gate
  remains something the deployment set and an operator can read back out of it.
  When a caller passes one, the environment is not consulted — a stage is opened by
  its own configuration or not at all.

## 0.12.37

### Patch Changes

- dc3ac77: Retire the `scaffold.userAdmin` generator in favour of `@pikku/addon-admin`, and
  point the console's user directory at it.

  The generator and the addon shipped the same six operations — list, create, ban,
  remove, revoke-sessions, set-password — over the same `admin:users:*` scopes and
  the same `@pikku/better-auth` implementation, differing only in what the RPCs
  were called. The console named the generator's spelling, `pikkuAdminListUsers`
  and its siblings, so the addon that superseded it had no caller at all: wiring
  `@pikku/addon-admin` into an app left the Users page as dead as before.

  The console now calls `admin:listUsers`, `admin:createUser`,
  `admin:setUserBanned`, `admin:removeUser`, `admin:revokeUserSessions` and
  `admin:setUserPassword` — the addon under the `admin` namespace that
  `wireAddon({ name: 'admin', package: '@pikku/addon-admin' })` gives it, the same
  convention by which the console reaches its own addon as `console:*`.

  To migrate, drop `userAdmin` from the `scaffold` block of `pikku.config.json` and
  wire the addon once, anywhere under your functions source:

  ```ts
  import { wireAddon } from '#pikku/addon'

  wireAddon({ name: 'admin', package: '@pikku/addon-admin' })
  ```

  `pikku all` deletes the generated `admin/user-admin.gen.ts` and its schemas on
  the next run. That deletion is not tidying: left on disk the file keeps
  registering the old six, so an app that installed the addon would answer to two
  spellings of the same calls. `pikku validate` already fails an app with a console
  and no admin addon wired, and names this wiring in the fix.

  A host driving these operations from its own hand-written functions is
  unaffected — the implementations still live in `@pikku/better-auth`, which is why
  the addon needed none of its own.

## 0.12.36

### Patch Changes

- 3d75643: Run the app's server lifecycle in generated entries, and make an out-of-band
  account signable-in.

  `pikkuServerLifecycle` was only ever called by `pikku dev` and `pikku serve`, so
  an app that seeds its first admin account, probes a dependency, or warms a cache
  in `beforeStart` did all of that in development and silently skipped it
  everywhere it was actually deployed. The standalone entry and the shared node
  server entry — the one behind every `target: 'server'` unit — now import the
  app's lifecycle and call it: `beforeStart` after `init` and before the port
  opens, so work that must finish before the first request has, `afterStart` once
  the server is listening, and the stop hooks handed to the signal handler that
  already owns shutdown rather than a second listener racing it. Each shutdown
  step is isolated from the ones after it, so a hook that throws is logged without
  taking the service teardown and the socket close down with it.

  Separately, `createAuthUser` and `setAuthUserPassword` wrote credential accounts
  with no `issuer`. From better-auth 1.7 a credential account is matched by its
  issuer as well as its provider, so those accounts were invisible to sign-in,
  `updatePassword` and `findCredentialAccount` — a user who plainly existed in the
  table was reported as "user not found". The field is written only when the
  resolved schema has it, so older better-auth keeps working, and
  `setAuthUserPassword` repairs an account that predates the fix.

## 0.12.35

### Patch Changes

- 14059e0: Remove the bare aliases for the five better-auth plugin factories.

  `actor`, `ban`, `credentialOAuth`, `delegatedAuth` and `fabric` were kept beside
  `pikkuActor`, `pikkuBan`, `pikkuCredentialOAuth`, `pikkuDelegatedAuth` and
  `pikkuFabric` when the factories were renamed. Two exported names for one value
  is what the rename set out to end — a bare `fabric()` or `actor()` in a
  `plugins: [...]` list is indistinguishable from better-auth's own factories —
  and it left the repo failing its own duplicate-export check.

  Rename any remaining call: `actor(...)` becomes `pikkuActor(...)`, and so on.
  The plugins and their ids are unchanged.

- 4d0a548: Provision the declared personas from the fabric plugin instead of the server lifecycle.

  `provisionPersonas` was documented as a call an app makes from `pikkuServerLifecycle`'s `afterStart`. That hook is invoked by `pikku serve` and `pikku dev` and by nothing else — no deploy runtime calls it — so on any stage deployed to Workers or a serverless target the provisioning never ran, and every persona signed in holding no roles.

  `pikkuFabric` now takes `personas`. The operator endpoint resolves the address the caller wants to act as; a miss provisions the declaration and looks again. On a stage that already holds the persona that is one query, and the pass only runs when there is genuinely something absent to create.

  Sign-in no longer creates accounts of its own. `OperatorSignInOptions.createMissing` and `PIKKU_PERSONA_CREATE_MISSING` are gone, and an address no declaration claims stays a 404 however many times it is asked for. `provisionPersonas` is no longer exported — the plugin is the only caller.

  `pikku persona sync <environment>` is unchanged: it still reports who an environment will provision and why anyone was skipped, and still writes nothing.

- Updated dependencies [e92e30b]
- Updated dependencies [781797c]
- Updated dependencies [ccab6ed]
- Updated dependencies [4d0a548]
  - @pikku/core@0.12.101

## 0.12.34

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

- Updated dependencies [a0ed1e8]
  - @pikku/core@0.12.100

## 0.12.33

### Patch Changes

- 7a15c9c: An actor credential is one persona's, not everyone's

  `SCENARIO_ACTOR_SECRET` was a skeleton key. Anyone holding it could post any
  `actor: true` address to `/auth/sign-in/actor` and get that persona's session —
  including the `admin` persona, which provisioning grants real admin. The browser
  switcher held it too, baked into the dev bundle as `VITE_SCENARIO_ACTOR_SECRET`,
  so "the reviewer can sign in as each kind of user" and "the reviewer's bundle is
  entitled to every persona" were the same fact.

  It is now a root that credentials derive from, never one that is presented:

  ```ts
  deriveActorSecret(root, email) // HKDF-expanded HMAC-SHA256 over the address
  ```

  The endpoint re-derives the expected value for whichever address is signing in
  and compares, so nothing is stored or looked up, a credential minted for one
  persona is refused for every other, and rotating the root invalidates all of
  them at once. The root itself is no longer a valid credential, and a root under
  32 characters refuses the endpoint rather than deriving weak credentials from
  it — the server log says why, the client is not told.

  What that buys, in the places that used to need the whole key:

  - **`pikku dev`** mints one credential per declared persona into
    `VITE_DEV_ACTOR_SECRETS` and no longer writes `VITE_SCENARIO_ACTOR_SECRET` at
    all. The root stays on the server.
  - **`pikku persona secret <id>`** mints them for anything else, and a run given
    `PIKKU_PERSONA_SECRETS=id=secret,…` can sign in as those personas and no
    others — asking for one outside the list throws naming the persona instead of
    falling back to the root.

  `useDevActors()` and `<DevActorSwitcher />` take `secrets` (one per address)
  where they took `secret`, and an actor with no credential is no longer offered
  rather than rendering a row that 401s. `HttpPersonasConfig.secret` and the
  Playwright provider's `secret` additionally accept a resolver, which is how a
  partially-credentialled run is expressed.

- Updated dependencies [ee9da9e]
- Updated dependencies [7a15c9c]
- Updated dependencies [ee9da9e]
  - @pikku/core@0.12.99

## 0.12.32

### Patch Changes

- af2bde4: Persona provisioning actually provisions.

  Two things stopped `provisionPersonas` from ever creating an account. It read
  `$context` off the better-auth instance without awaiting it — every other call
  site does — so the orphan sweep died on `undefined.findMany`, and a cast to
  `any` kept the compiler quiet about it. And nothing set `PIKKU_ENV`, so the
  environment rule failed closed and skipped every persona before it got that
  far; `pikku dev` now names the local environment from `environments` in
  pikku.config.json, preferring one called `local`.

- Updated dependencies [80eb5c0]
- Updated dependencies [2252016]
  - @pikku/core@0.12.98

## 0.12.31

### Patch Changes

- a3deea4: Export `PLATFORM_USER_ID` from the package root.

  It is the identity a host app runs platform-initiated work as — a scheduled task
  signing itself in, for one — but the package only exported the plugin that owns
  it, and there are no subpath exports, so no consumer could name it without
  copying the literal.

- 2a02288: Let a virtual user run against a deployed stage.

  Until now the scaffolded run could only sign its personas in with
  `SCENARIO_ACTOR_SECRET`, which only `pikku dev` serves — so a run against a
  deployed target failed before its first turn. `runVirtualUser` now takes an
  optional short-lived Fabric operator token, handed in by whoever starts the run
  and passed through to `createPersonas` as `operator`.

  Handed in rather than fetched on demand: a stage that could ask for a token
  would be holding a credential able to mint admin sessions for itself for as long
  as the box lives. It holds one receipt, for one run, and the receipt expires. It
  is never written to the run record — only `FABRIC_OPERATOR_TOKEN` in the
  environment is read, and only as the fallback for a run nobody handed a token to.

  `HttpPersonasConfig.signInPath` now applies to the operator path too, so an app
  that mounts auth under `/api` can say so once.

  The framework's own virtual-user RPCs no longer enter a virtual user's
  catalogue. A persona whose role carries `virtualUser:*` could otherwise start
  further runs, read back every run's transcript — an adversarial run's steps are
  working exploits against the same app — and put a persona on a schedule that
  outlives it.

  The scheduled tick now runs as the platform user, and starts its runs through
  the same door a person uses.

  The scaffolded `startVirtualUserRun` RPC is gone — not the `startVirtualUserRun`
  helper `@pikku/core/virtual-user` now exports, which is the shared record-writer
  `runVirtualUser` calls. The RPC existed only so the tick could record a run
  without holding a session, which meant the persona checks, the
  production-disposition rule and the record lived in two places that would
  eventually disagree. The tick calls `runVirtualUser` over RPC instead, and the
  scaffold emits `virtualUserPlatformSession` to give it an identity:

  ```ts
  wireScheduler({
    name: 'virtualUsers',
    schedule: '0 * * * *',
    middleware: [virtualUserPlatformSession],
    func: tickVirtualUserSchedules,
  })
  ```

  `pikku-platform` is the platform's own principal and already exists for exactly
  this — a reserved user row created with no credential account of any kind, so no
  sign-in method can resolve it, and one the user directory already filters out, so
  unlike a seeded service account it costs no phantom member in any list, seat
  count or bill.

  The middleware is attached to the task rather than declared as tag middleware
  over `/rpc`, which cannot set a session at all: `runScheduledTask` builds its
  wire with a `sessionService`, so the session set here is the one the function is
  frozen with. A tick wired without it is refused for want of a session, and one
  carrying the wrong scope is refused on `virtualUser:run` — both now covered by
  tests.

  A Fabric operator can now actually start the run it signs in to start.

  `fabric()` granted its operator row `admin` and nothing else. `admin` is this
  package's own root — pikku's parent-grant rule walks down from a root that is
  held, and the virtual-user scaffold declares `virtualUser` as a root of its own
  precisely so a role can carry `virtualUser:run` without also implying
  administration. So the operator was refused by `runVirtualUser`, the one
  function the operator sign-in exists to reach.

  The operator is now granted the roots in `OPERATOR_SCOPE_ROOTS`
  (`admin`, `virtualUser`) rather than a bare `admin`. Listed rather than
  collapsed to `*`, which would make every operator a superuser on every app for
  the sake of one function: an operator still holds nothing in the application's
  own domain, and a root the app never declared is skipped rather than stored.

  The grant is also re-checked on every operator sign-in instead of only when the
  row is created. It is deliberately logged rather than thrown, so a single
  failure used to leave that operator permanently unprivileged with nothing to
  retry it, and a root added to the set later would never have reached the
  operators that already existed.

  The scaffolds no longer keep their logic inside the CLI's template strings.

  Code written as text inside a template literal is never compiled, never linted,
  and testable only by matching the source the CLI emits — so a dead branch or a
  duplicated loop survives there indefinitely. Five scaffolds were carrying real
  logic that way, and it now lives in `@pikku/core` alongside the types it uses,
  leaving each serializer to emit only what is genuinely per-application.

  - **virtual-user** — 677 lines: the run driver, the persona and disposition
    rules, the schedule writer and the serializers, now
    `@pikku/core/virtual-user`. The guarantee that an operator token never
    reaches the run record used to be a regex over emitted text; it is now
    structural, because `startVirtualUserRun` has no parameter to pass one to.
  - **workflow** — the two status streams were an ~80-line poll loop each,
    identical apart from three fields, now one `streamWorkflowRunStatus` told
    whether to be detailed. Fixes three latent bugs both copies shared: a
    `setInterval(async …)` whose poll threw produced an unhandled rejection; a
    poll that threw left the channel open rather than ending the stream; and the
    interval fired whether or not the previous poll had returned, so a slow store
    put two polls in flight and sent the init frame twice.
  - **emails** — ~190 lines of HTML escaping, trusted-root allowlist and
    single-pass substitution, now `renderEmail` in `@pikku/core/services`. This
    was the security-sensitive one, and compiling it surfaced a bug the template
    string had been hiding: `{{ content }}` was written unescaped in every render
    rather than only in the layout it is the slot for, so a caller passing
    `data.content` to a template that named it got raw HTML out. Nested lookups
    also used `in`, which walks the prototype chain; nothing inherited actually
    reached the output — every step past a prototype hit lands on a function,
    which is neither traversed nor written — so that one is a closed door rather
    than a fixed leak.
  - **agent** — both callers built the same options object; now
    `agentCallOptions`, typed against `AgentInput` rather than a second copy of
    its shape.
  - **console** — two branches that could only survive uncompiled: a catch block
    identical to its try, and an if/else whose arms were the same call.

  Behaviour is unchanged throughout, and the emitted modules are the same modules
  — the emails scaffold's ten escaping tests pass untouched through core. The five
  serializers shrink from 1,936 lines to 1,281, and what they used to emit is now
  covered by 75 tests that run the code rather than by regexes over the text.

- Updated dependencies [1cc50ef]
- Updated dependencies [a3deea4]
- Updated dependencies [2a02288]
  - @pikku/core@0.12.95

## 0.12.30

### Patch Changes

- 0b1bf53: Actor sign-in gates on which command is running, not on whether a secret happens
  to be set

  `actor()` decided whether to work by asking "is a secret configured". That
  question is wrong in both directions, and both directions cost something real.

  In development it charges every contributor a hand-managed `SCENARIO_ACTOR_SECRET`
  for a server that is never production, and when they skip it the frontend renders
  no quick-login control — a state indistinguishable from "no personas declared" or
  "persona metadata unreadable". A consumer app ended up baking a `VITE_DEV_ACTOR_SOURCE`
  marker into its bundle purely to tell those three apart from outside the
  container, which is a diagnostic that only exists because the gate swallowed its
  own reason.

  In production it does the opposite. A `SCENARIO_ACTOR_SECRET` that reached a
  deployed environment — an inherited `.env`, an image built from a dev shell —
  silently enabled passwordless sign-in as any declared persona, provisioning
  having granted those personas their real roles. Nothing said so.

  So the gate now reads `PIKKU_DEV_ACTOR_SIGN_IN`, a positive marker `pikku dev`
  sets on its own process. It is deliberately not `NODE_ENV`. `NODE_ENV` is written
  by bundlers, test runners and process managers, and it is simply absent in plenty
  of real deployments, so `NODE_ENV !== 'production'` fails **open** in exactly the
  environments where being wrong is expensive. A marker fails closed: only the dev
  command sets it, and its absence is the answer everywhere else.

  Scenario and e2e suites do legitimately sign actors in against a deployed stage,
  so a hard "dev only" rule would have deleted the scenarios feature rather than
  secured it. One escape hatch, deliberately worded:
  `PIKKU_ALLOW_ACTOR_SIGN_IN=passwordless-actor-sign-in`. The accepted value is a
  sentence rather than `true` so the hatch cannot be reached by habit, and any
  other value is ignored _and_ warned about, naming the literal that would have
  worked — a near miss means somebody meant to enable this and believes they did.

  There is deliberately no build-time equivalent. A `allowOutsideDev` option would
  be compiled into the bundle, so nothing about a running deployment would tell you
  whether its actor endpoint is open, and `pikku serve` could clear a marker but
  never a constant. An env var is the auditable form: greppable across
  deployments, visible where the deployment is configured, and clearable.

  **Signing in and provisioning are now separate powers.** Creating an
  `actor: true` row for an address that has none requires `pikku dev`
  specifically; the opt-in permits authentication only, refusing an unknown
  address with `No actor account exists for that address`. So a stage that must
  run scenarios can be signed into as the personas provisioned there without also
  becoming a place where anyone holding the secret can mint identities. The
  endpoint was the only thing that created actor rows, so the deployment now
  writes them itself at boot through `provisionPersonas` — see its own changeset.

  Nothing here fails quietly. An open gate logs which branch opened it. A shut gate
  with a secret wired to it warns, because that is a misconfiguration rather than a
  no-op — at wiring time for a plain-string secret, and on the first refused request
  for a lazy one, since resolving a lazy secret at boot would mean a vault round-trip
  for a value the process may never need. A refusal returns
  `Actor sign-in is disabled outside \`pikku dev\``, distinct from the existing
`Actor sign-in is not configured`, so a caller can tell "this stage does not run
  scenarios" from "this stage meant to and lost its secret".

  The `user.actor` column is still declared when the gate is shut. A schema that
  differs between development and production would be a worse failure than the one
  being closed.

- 0b1bf53: Export `delegatedAuth` from the package barrel, so `import { delegatedAuth } from '@pikku/better-auth'` resolves — only its types were re-exported, leaving the factory reachable from its own module alone. Refresh `PLUGIN_REGISTRY`: drop `admin`, which pikku refuses, and add the shipped-but-unlisted `ban` and `credentialOAuth`.
- 0b1bf53: Provision the app a persona signs into as a grant, not just a declaration.

  `CorePersona.app` decided where a browser run navigated and nothing else, so
  "which frontend may this person reach" was a fact only the test runner held and
  the deployment could not enforce. It is now a scope: the CLI derives an `app`
  tree from the apps the personas name, and `provisionPersonas` grants
  `app:<name>` alongside the roles.

  Carried as a scope rather than a per-app column so it resolves at the session
  boundary like every other grant — revocable at runtime from the console, not
  inherited by a restricted API key, and one query for which apps a user may
  reach instead of a migration per frontend. A single-frontend product declares
  nothing and is unaffected.

  `app` is reserved as a scope root: a `defineScope` call that also declares it
  now fails the build rather than shadowing the derived tree.

- 0b1bf53: Personas are provisioned by the deployment, not by the CLI

  Signing a persona in was what created their account: the actor endpoint upserted
  an `actor: true` row on first sign-in and nothing else did. That is now the wrong
  way round — creating an actor row is a power the endpoint only has under
  `pikku dev`, so a stage whose sign-in is shut could not be provisioned at all,
  and one whose sign-in is open would have had to accept identity minting as the
  price of running scenarios.

  The obvious fix was to have `pikku persona sync <environment>` write the rows
  itself, and that fix is wrong in a way worth naming: the CLI has no connection to
  a deployed environment's database. It resolves one from the local project config,
  so `pikku persona sync staging` would read staging's API and write whatever
  database the checkout happens to point at — right for a developer's own stage,
  silently wrong everywhere else.

  So provisioning happens where the database already is. `@pikku/better-auth`
  exports `provisionPersonas`, which an app calls from its server lifecycle:

  ```ts
  import { provisionPersonas } from '@pikku/better-auth'
  import {
    personaConfigs,
    personaEnvironments,
  } from '#pikku/pikku-personas.gen.js'

  await provisionPersonas(singletonServices, {
    personas: personaConfigs,
    environments: personaEnvironments,
  })
  ```

  It creates each missing account through better-auth's own adapter, applies the
  roles the persona declares, and is additive — it never revokes. A deploy carries
  its personas with it, and no credential has to travel to reach a database.

  Two properties carry over, and one is new:

  - **A real user's address is refused**, rather than being granted the persona's
    roles. If a row exists for that address without `actor`, provisioning stops and
    names the persona, because the alternative is silently handing somebody else's
    account an `admin` grant.
  - **The environment rule still decides who is provisioned.** The same
    `personaEnvironmentRefusal` that decides who may _run_ against an environment
    decides who gets an account in it — two rules would drift, and the one that
    drifted would leave an account standing in production for a persona the engine
    then refuses to sign in. The generated personas file now carries
    `personaEnvironments` so the rule can be applied inside the bundle; only the
    `production` flag is projected into it, because an environment's `apiUrl` and
    paths belong to the machine running `pikku scenario`.
  - **A persona you delete leaves an account behind, and now you hear about it.**
    Additive provisioning has a hole: the account keeps every role it was granted,
    and the actor endpoint authenticates on the `actor` column alone without
    consulting the declaration, so an `admin` persona nobody declares any more is
    still a live way in wherever that endpoint is open. Provisioning warns about
    every actor account no declared persona claims; `orphans: 'ban'` shuts them
    through the same `banned` column the console's ban RPC writes, revoking their
    sessions and leaving the row, its grants and its history intact — and lifting
    the ban again by itself if the persona comes back. `report` stays the default
    because a rolling deploy provisions from the new declaration while the old
    replica is still serving the previous one.
  - **`pikku persona sync <environment>` now reports rather than writes.** It
    prints who the environment will provision, with which roles, and why anyone was
    skipped — which is what tells you _before_ a deploy whether the accounts you
    expect will appear. It needs no `SCENARIO_ACTOR_SECRET` and no database.

- Updated dependencies [0b1bf53]
  - @pikku/core@0.12.94

## 0.12.29

### Patch Changes

- 4450b2a: Name the missing key when a secret is not found.

  Every `SecretService` threw a bare `Requested secret not found`. In a deployed
  runtime the stack is minified, so the message was the only evidence there was —
  and it identified neither the key nor the service. Each implementation now names
  the key it looked for; the better-auth middlewares that skip on an absent secret
  match the prefix through one shared predicate instead of the whole string.

- c63adb8: Say so when a request carries `x-pikku-impersonate-user-id` and the session middleware was registered without an `impersonation` option.

  The option is opt-in and omitting it was silent: the header was read by nobody and the request ran as the caller that signed in. A deployed stage's scenario and virtual-user runs sign in with a Fabric operator token and name the persona in that header, so an app that never passed the option ran every persona as the operator — a row with no membership anywhere — and the only symptom was assertions failing against data the persona should have been able to see.

  Both `betterAuthSession` and `betterAuthStatelessSession` now warn once per process instead.

- Updated dependencies [4058c3a]
- Updated dependencies [4058c3a]
- Updated dependencies [4058c3a]
- Updated dependencies [4058c3a]
- Updated dependencies [4058c3a]
- Updated dependencies [4058c3a]
- Updated dependencies [114c079]
- Updated dependencies [4450b2a]
- Updated dependencies [4058c3a]
- Updated dependencies [4058c3a]
  - @pikku/core@0.12.93

## 0.12.28

### Patch Changes

- b521f1b: Resolve the persona to impersonate during the fabric operator sign-in.

  `POST /sign-in/fabric` now takes an optional
  `actAs: { email, name?, create?, role? }`
  and returns `actAs: { userId }` — the stage's own id for that address, looked up
  before creating and created only when asked.

  It has to happen there. Impersonation names a user id, a persona only knows an
  email, and since better-auth's `admin()` plugin was dropped no HTTP endpoint
  lists users — so the two calls the scenario runner made to resolve one
  (`/auth/admin/list-users`, then `/auth/admin/create-user`) had nothing left to
  reach and every deployed persona failed with `YOU_ARE_NOT_ALLOWED_TO_LIST_USERS`.
  The adapter is already in hand on the sign-in request and the operator token has
  already been verified, so the lookup is free and gated by the same check that
  mints the session.

  A created row gets a `role` only when the caller names one. pikku has no `role`
  column of its own any more, but an app may still run better-auth's `admin()`
  plugin and constrain that column, so the persona's first role is passed through
  for those.

  `OperatorSignInOptions.adminPath` is removed; nothing points at it any more.

  A Fabric operator row now also satisfies the default impersonation gate.
  `fabric()` grants the `admin` scope only when handed a `ScopeService`, and no
  app template wires one — so the operator signed in holding nothing and every
  impersonated request fell back to the operator's own session. The `fabric`
  column is written by nothing but that sign-in, after an RS256 verification
  against the stage's public key, so the row's existence is the authorization.
  The scope half of the gate still fails closed.

- Updated dependencies [b521f1b]
  - @pikku/core@0.12.92

## 0.12.27

### Patch Changes

- 09aff02: Let a Fabric operator token be scoped to one stage.

  Every stage verifies against the same `FABRIC_AUTH_PUBLIC_KEY`, so a token
  carrying only an operator and a purpose is admin on all of them at once. That
  was contained while the token never left the control plane, and stops being
  contained the moment one is handed to a scenario run or CI.

  `fabric()` now takes `audience` — the stage's own id, `FABRIC_STAGE_ID` in a
  Fabric deploy. A token carrying `aud` is refused unless `audience` is configured
  and matches, so a stage that has not been told who it is cannot be the weak one.
  Tokens without `aud` behave exactly as before, which keeps the existing
  server-to-server callers working while the claim rolls out.

- Updated dependencies [09aff02]
  - @pikku/core@0.12.91

## 0.12.26

### Patch Changes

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

- 266e3bc: One door per name: `@pikku/core/ecosystem/*` and the package root are gone

  `@pikku/core` published every module twice. `ecosystem/http` re-exported
  `./http`, `ecosystem/services` re-exported `./services`, and a name was
  reachable through either — so every addition had to be made in two places, and a
  consumer's import said nothing about what it actually used. The package root was
  the same problem at a larger scale: a single barrel of 206 names that no bundler
  could take apart, and the one specifier that revealed nothing at all.

  Both are deleted. Every name now lives on the subpath that owns it, and every
  import carries that subpath — `@pikku/core/http`, `@pikku/core/services`,
  `@pikku/core/errors`, `@pikku/core/types`.

  Deleting the facades meant the raw subpaths had to become a superset of them,
  which they were not: the facade tree had accumulated 25 names with no raw home
  and about 26 more filed under a different area than the module they came from.
  Those names moved to the area that owns them, and three areas were published as
  new entry points rather than left on a root that is going away — `./types` (the
  shared type surface, the largest single destination), `./state` and
  `./classification`.

  `./classification` is one door onto one subject: what a value is and how it must
  be handled. Its three halves would each have been an entry point — the brands
  and manifest types, the stored-form helpers (`hashToken`, `unsafeAsSealed` and
  friends), and `SecretValue` — split by whether a name happens to be a type or a
  value, which is the same defect as the facades. The duration and versioned-id
  helpers went to `./utils`, which already published, and `PikkuRequest` went to
  `./function`: it is the transport-agnostic request base, not an HTTP one — HTTP
  has `PikkuHTTPAbstractRequest`, and the only thing outside core that extends
  `PikkuRequest` is Azure's timer request.

  `./types` inherited the root barrel's habit before it inherited its contents, so
  the names with an owner elsewhere were moved off it. The middleware types and the
  five middleware factories — `pikkuMiddleware`, `pikkuMiddlewareFactory`,
  `pikkuChannelMiddleware`, `pikkuChannelMiddlewareFactory` and
  `pikkuAgentMiddleware`, runtime values on a types entry point — are now
  `@pikku/core/middleware`; the function meta types are `@pikku/core/function`;
  `SerializedError` is `@pikku/core/errors`; and the generic TypeScript helpers
  (`MakeRequired`, `PickRequired`, `PickOptional`, `RequireAtLeastOne`,
  `JSONPrimitive`, `JSONValue`) are `@pikku/core/utils`. What is left on `./types`
  is the vocabulary the wirings share, which no single module owns.

  `pikku` was itself a root barrel — `export * from '@pikku/core'` — and
  now exports only the services it bundles.

  One module survives at the old specifier, and only for the bootstrap:
  `packages/cli` is generated by the _published_ CLI pinned in its `build.sh`, and
  that CLI still writes a bare `@pikku/core` into the files it generates for the
  CLI itself. `bootstrap-compat/root.ts` carries the eight types it names, a test
  in core fails if that list grows, and it goes when the pin moves to a CLI
  released from this branch. The adapter names the pinned CLI reaches for —
  `pikkuState` and `CreateWireServices` — are rewritten to `@pikku/core/state` and
  `@pikku/core/types` by the same `build.sh` patch pass, so no second shim is
  needed for them.

  A guard test keeps the root shut: it parses imports and rejects a bare
  `@pikku/core` rather than grepping for it, because several tests hold a user's
  file as a template literal, where `import … from '@pikku/core'` is fixture text
  rather than an import this repo makes.

  An agent scaffold a project generated under an older CLI is refreshed rather
  than left to fail: `pikku all` already deleted one importing an entry point
  `@pikku/core` no longer publishes, and the `#pikku` hub joins that list.
  Without it a project that scaffolds the agent endpoint but
  declares no agents keeps the old file forever — the generator that would rewrite
  it only runs when agents exist, and the file being present is what stops it
  being regenerated as missing.

  `pikku new addon` also wrote a tsconfig `paths` map naming only the deleted hub.
  An addon's `imports` map points into `dist`, so `paths` is what resolves
  `#pikku/<leaf>` for the addon's own source build — it now names the two leaf
  patterns, in both the addon and its test harness.

- 6eef0a0: Bump every dependency to its latest compatible minor/patch across the monorepo.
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
- Updated dependencies [02a70cd]
- Updated dependencies [aeef159]
- Updated dependencies [a281de6]
- Updated dependencies [266e3bc]
- Updated dependencies [02a70cd]
- Updated dependencies [786dae5]
- Updated dependencies [6eef0a0]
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

## 0.12.25

### Patch Changes

- 6794681: Publish the ecosystem surface as per-area sub-barrels under `@pikku/core/ecosystem/*`, and point generated code, the CLI, the inspector and the runtime adapters at them.

  348 names that only generated code, the toolchain or a runtime adapter ever imports now have a second home on `@pikku/core/ecosystem/<area>` — one sub-barrel per area, matching how core already publishes its entrypoints, so no single barrel grows without bound and a consumer only pulls in the area it uses.

  This step is additive: every name is still exported from the entrypoint it was published from before, so nothing downstream breaks. Removing them from the app-facing barrels is a later change, and needs a release carrying `./ecosystem/*` first.

- a7fcd2e: Declare dependencies that were imported but missing from `package.json`

  `@pikku/openapi-parser` and `@pikku/better-auth` imported `zod`, `@pikku/next`
  imported `path-to-regexp`, `@pikku/cli` imported `kysely`, and
  `@pikku/assistant-ui` imported `rxjs`, none of which were declared. Each
  resolved through Yarn hoisting inside the monorepo and would fail for anyone
  installing the package on its own.

  `rxjs`, `kysely` and `path-to-regexp` reach consumers through public
  signatures — `Observable<BaseEvent>` is the return type of a published method,
  and `createCoercionPlugin` returns a `KyselyPlugin` — so they are runtime
  dependencies rather than build-only ones.

  `@pikku/assistant-ui` pins `rxjs` to the exact `7.8.1` that `@ag-ui/client`
  pins, rather than a caret range. The two packages exchange `Observable`s, so a
  range that floats to a second copy gives them two incompatible `Observable`
  types.

  `@pikku/kysely` also drops `SqliteSerializePlugin`, an alias of
  `SerializePlugin` that has been marked `@deprecated` in favour of it. Use
  `SerializePlugin`.

- Updated dependencies [7406bfe]
- Updated dependencies [6794681]
  - @pikku/core@0.12.84

## 0.12.24

### Patch Changes

- 3a4d50a: Five `console:scope*` descriptions and two `pikku *-prune` warnings promised a
  grant or revoke "takes effect on their next request — no re-login". That is
  only true when `withResolvedScopes` actually resolves, and it skips resolution
  whenever `mapSession`/`mapKey` has already set `scopes` — which is
  authoritative and deliberately never overridden.

  So an app whose `mapSession` derives scopes from something like
  `result.user.role` — the shape the `wire-scope` scaffold teaches — can grant a
  scope from the console, see it stored, and have it never reach a session. The
  revoke direction is worse: `roles prune` and `scopes prune` reported that users
  lose the scopes on their next request when in fact they keep them.

  Copy only; no behaviour change. The docblock on `withResolvedScopes` now states
  that the propagation guarantee is conditional on resolution running at all, so
  the next person copying that sentence into UI copy carries the caveat with it.

## 0.12.23

### Patch Changes

- 8ad051c: feat(better-auth): store-backed sessions with a header or cookie transport

  `betterAuthStatelessSession` verifies a signed cookie blob, which is why the
  package's `cross-site-cookies.ts` rejected better-auth's `bearer()` plugin:
  resolving an opaque `session_token` meant a database lookup, and that forces an
  app onto `betterAuthSession` and bundles the full better-auth server into every
  unit. That reasoning holds only while the session lives in the database.

  `betterAuthStoreSession` resolves a session through better-auth's
  `secondaryStorage` instead. There the session token IS the store key, so one
  `get` yields `{ session, user }` — no database read, and no better-auth server
  in the bundle. Because sign-out deletes the store entry, revocation is
  immediate, unlike the stateless middleware's cookie cache.

  The credential is better-auth's own signed session token, arriving on
  `Authorization: Bearer …` or on its session cookie, selectable per app via
  `transports`. That distinction is not a preference: a browser cannot set a
  header on a top-level navigation, so a server-rendered app has only the cookie,
  while a single-page app fetches everything from JavaScript and needs no cookie
  at all. Both carry the same value, verified with the same HMAC better-auth signs
  it with, so an app carries one path and never two.

  Enable better-auth's `bearer()` plugin to obtain the header form — it echoes the
  token on `set-auth-token`, which the better-auth clients already read. Because a
  header-carried credential is not tied to an origin, this also serves clients a
  cookie cannot reach: a third-party preview iframe under WebKit, or a native
  client whose webview origin is a custom scheme.

  `SessionStore` is deliberately the same `get`/`set`/`delete` triple better-auth
  already expects, so one object serves both. `inMemorySessionStore` is included
  for tests, and `prefixedSessionStore` namespaces keys so several tenants can
  share one backing store — pass the prefixed store to better-auth's
  `secondaryStorage` too, so both sides agree on the key.

- fd9d834: Stop publishing internals that only their own package or file used. The declarations stay; only the entrypoint re-export is removed, so nothing that imported a name from where it is declared is affected.
- Updated dependencies [063f43a]
- Updated dependencies [ce66bf8]
- Updated dependencies [d0307a8]
- Updated dependencies [ce66bf8]
- Updated dependencies [3ad2131]
- Updated dependencies [b930dca]
- Updated dependencies [b95e77d]
- Updated dependencies [fd9d834]
- Updated dependencies [8978fbd]
  - @pikku/core@0.12.82

## 0.12.22

### Patch Changes

- cba98fb: Security hardening sweep
  - **Content uploads require a signature**, matching reads. `handleUpload` previously validated the path and the size limit and then wrote the file, so an unauthenticated `PUT` to the upload prefix landed on disk. The express server, which verified nothing at all, now verifies both uploads and reads.
  - **The remote-RPC prefix is matched case-insensitively.** The router matches routes case-insensitively, so `/Remote/RPC/fn` reached the same handler while a case-sensitive `startsWith('/remote/rpc/')` let it past the mesh trust gate and the token's `fn` binding.
  - **Dev quick-login refuses proxied requests.** The gate checked the hostname only, so a request forwarded with `Host: localhost` was auto-provisioned a root-admin session. Proxy markers (`forwarded`, `x-forwarded-*`) now refuse regardless of what they claim, and dev login is inert in production.
  - **Logout clears the session cookie** instead of re-signing an absent session into a fresh, unexpired one.
  - **Short-flag cluster parsing is bounded**, closing a CLI-over-channel denial of service.
  - `allowedHosts` is carried into secret definition meta.

- Updated dependencies [41c1a95]
- Updated dependencies [ce96383]
- Updated dependencies [7e60867]
- Updated dependencies [f8f1244]
- Updated dependencies [dcf20cb]
- Updated dependencies [6512384]
- Updated dependencies [e3b4c14]
- Updated dependencies [efd0ed1]
- Updated dependencies [cba98fb]
- Updated dependencies [ce96383]
- Updated dependencies [f8f1244]
- Updated dependencies [f8f1244]
- Updated dependencies [6e93a35]
- Updated dependencies [6dada45]
  - @pikku/core@0.12.80

## 0.12.21

### Patch Changes

- 78b29f0: `SecretService` now returns a `SecretValue<T>` rather than the bare value, so a
  vault secret cannot reach a sink by accident.

  `SecretValue` is nominally typed, which means it is not assignable to `string`
  (or to any other concretely-typed field). Every sink with a real type — a
  database column, an email body, a session payload — rejects it with no lint
  rule involved. The sinks typed `any`, `unknown`, or a free generic — the logger,
  queue payloads, webhook and email inputs, and a function's own output — are
  guarded with `Safe<T>`, which collapses a `SecretValue` found anywhere inside
  `T`, however deeply nested, to `never`.

  Unwrap deliberately at the point the secret reaches the wire:

  ```ts
  const secret = await secrets.getSecret('BETTER_AUTH_SECRET')
  betterAuth({ secret: secret.reveal() })
  ```

  Two behaviours cover what types cannot see. Structured serialization redacts —
  `JSON.stringify` and node's inspect both yield `[secret]`, so an audit or log
  write stays honest without crashing the request. String coercion throws
  `SecretCoercionError`, because a template literal is always a leak.

  `AuditLog.write` is guarded the same way as the logger, since an audit event
  carries `input` and `metadata` as `unknown` and nominality alone cannot stop a
  secret landing in one.

  `.reveal()` is the deliberate escape hatch, and what it hands back is an
  ordinary string as far as every sink signature is concerned. **PKU953** closes
  that gap: under `pikku all --security` the inspector reports a revealed secret
  that flows into a logger, an audit, a queue, an email or a webhook — `console` included.

  This also fixed a real one: `remote-addon-auth.ts` called `String(token)` on an
  `unknown` and wrote the result straight into an `Authorization` header.

- Updated dependencies [62ea4cc]
- Updated dependencies [9dddff8]
- Updated dependencies [78b29f0]
  - @pikku/core@0.12.76

## 0.12.20

### Patch Changes

- 45859cf: Keep a cross-site-embedded app signed in on browsers that refuse third-party cookies.

  `AUTH_COOKIE_CROSS_SITE` already rewrote every better-auth cookie to
  `SameSite=None; Secure; Partitioned` so a session survives inside a third-party iframe
  (the Fabric sandbox preview). That is a Chromium answer: `Partitioned` (CHIPS) is not
  implemented in WebKit, which blocks third-party cookie writes outright — and every
  browser on iOS is WebKit. On a phone, sign-in returned 200, the browser dropped the
  cookie, the next request arrived anonymous and the app bounced back to `/login`.

  The same flag now also enables a cookie relay, over storage the embedded frame is
  actually allowed to use. The auth handler echoes the cookies it just set in
  `x-pikku-cross-site-set-cookie` (JS can never read `Set-Cookie` itself); the client
  sends them back in `x-pikku-cross-site-cookie`, and every place this package hands
  caller headers to better-auth — `createAuthHandler`, `betterAuthSession`,
  `betterAuthStatelessSession`, `getAuthSession` and `callAdminApi` — merges that header
  into `Cookie` before reading the session. A real cookie always wins over a relayed one
  of the same name, so a browser that did store it stays authoritative.

  Sign-out becomes partly the client's job: deleting a cookie cannot reach the client's
  own storage, so a client implementing the relay must drop the entries the sign-out
  response expires. Under `betterAuthStatelessSession` a kept-around cache blob otherwise
  keeps verifying until it ages out.

  Both header names, `crossSiteCookies()`, `decodeSetCookies()` and
  `mergeRelayedCookies()` are exported for clients that implement the browser half — the
  echo header carries a percent-encoded JSON array, so the client needs the decoder to
  read it at all. A response carrying the echo header is marked
  `Cache-Control: no-store`: caches along the path know to be careful with `Set-Cookie`
  and nothing about this one, and a stored copy would hand one user's session to the next.

  Unchanged for everyone else: the relay is honoured only when `AUTH_COOKIE_CROSS_SITE`
  is set, which only a runtime that embeds its apps cross-site sets. A deployed app keeps
  `SameSite=Lax` cookies and ignores the header entirely.

- a7b26c5: rename the inspected declarations to `define*`: `wireScope` → `defineScope`, `wireSecret` → `defineSecret`, `wireVariable` → `defineVariable`, `wireCredential` → `defineCredential`

  `wire*` meant two unrelated things. A transport wiring attaches a function to
  something that can invoke it — `wireHTTP`, `wireChannel`, `wireScheduler`,
  `wireQueueWorker` and the rest — and the thing it wires runs. These four wire
  nothing: they are no-ops that exist only so the call typechecks, they are
  tree-shaken out of the build, and their whole job is to be found by the
  inspector's AST pass and turned into a type union. One word for both left the
  declaration reading like a registration with a runtime.

  So the vocabulary splits: **`wire*` is a transport, `define*` is an inspected
  declaration.**

  ```ts
  import { defineScope } from '@pikku/core/scope'
  import { defineSecret } from '@pikku/core/secret'
  import { defineVariable } from '@pikku/core/variable'
  import { defineCredential } from '@pikku/core/credential'

  defineScope({ admin: { scopes: { invoices: { scopes: { create: {} } } } } })
  ```

  **Breaking:** no alias is kept. Rename the four call sites; the module subpaths
  (`@pikku/core/scope`, `/secret`, `/variable`) are unchanged.

  The inspector matches these by identifier text, so a stale `wire*` call is not a
  type error — it is silently not extracted, and the generated union comes back
  empty. That fails as "this scope isn't declared" on code that was fine a moment
  ago, nowhere near the declaration. Grep for the old names rather than trusting a
  clean build.

  An addon published with `.pikku` output generated before this release re-exports
  `wireSecret` from `@pikku/core/secret` and will not typecheck against this core
  until it is rebuilt and republished.

- Updated dependencies [c984df6]
- Updated dependencies [63ff32b]
- Updated dependencies [ba6cc08]
- Updated dependencies [d007191]
- Updated dependencies [a7b26c5]
- Updated dependencies [457cb25]
- Updated dependencies [f7567ad]
- Updated dependencies [ba6cc08]
- Updated dependencies [a2e21e5]
- Updated dependencies [457cb25]
- Updated dependencies [86a50b9]
- Updated dependencies [0e0f6eb]
  - @pikku/core@0.12.73

## 0.12.19

### Patch Changes

- ae4f59a: Gate admin capabilities on scopes, and scaffold user management

  Admin capabilities were gated on `user.role === 'admin'` — a single text column
  meaning "can do everything". Impersonating a user, rebinding a shared
  credential and reading the user directory are distinct capabilities that one
  user can hold independently, so they are now scopes on an `admin` tree:

  | Gate                                   | Scope                    |
  | -------------------------------------- | ------------------------ |
  | impersonation                          | `admin:impersonate`      |
  | `credentialOAuth`'s `canLinkSingleton` | `admin:credentials:link` |
  | reading the user directory             | `admin:users:list`       |
  | creating a user out of band            | `admin:users:create`     |
  | ban / unban                            | `admin:users:ban`        |
  | delete a user                          | `admin:users:remove`     |
  | revoke a user's sessions               | `admin:users:sessions`   |
  | set a user's password                  | `admin:users:password`   |

  Holding the bare `admin` scope satisfies all of them via pikku's existing
  parent-grant rule, so it is a one-for-one replacement for the old role.

  better-auth's `admin()` plugin is still what implements ban, delete,
  session-revocation and set-password, so it stays. Its `user.role` column is no
  longer something pikku grants: it is _projected_ from the scope store when a
  session is built, and only from the scopes whose capability better-auth's own
  endpoints gate on the caller's role. Someone granted `admin:users:list` can read
  the directory — which goes straight to the auth adapter — without gaining the
  power to ban, and revoking a scope demotes the role on the next sign-in. Scopes
  remain the single source of truth.

  New `scaffold.userAdmin` in `pikku.config.json` generates the whole set —
  `pikkuAdminListUsers`, `pikkuAdminCreateUser`, `pikkuAdminSetUserBanned`,
  `pikkuAdminRemoveUser`, `pikkuAdminRevokeUserSessions` and
  `pikkuAdminSetUserPassword` — into your project. Listing or banning a user is
  ordinary application behaviour and must not require installing the console.
  Codegen fails with an actionable error if better-auth is wired without
  `admin()`. The console's Users page calls these same functions, showing each
  action only where the caller holds its scope.

  Every scaffold now emits a directory named for its domain — `scaffold/admin/`,
  `scaffold/rpc/`, `scaffold/agent/`, `scaffold/auth/`, `scaffold/console/`,
  `scaffold/graph/`, `scaffold/realtime/`, `scaffold/scenarios/`,
  `scaffold/webhook/`, `scaffold/workflow/` — holding its wiring file beside a
  `*.schemas.gen.ts` sibling, and every generated payload is a zod schema instead
  of a TypeScript generic. The schemas have to stand alone: the inspector reads a
  zod schema by importing the module that declares it, which it cannot do for a
  wiring file whose relative pikku-types import per-unit deploy codegen rewrites.

  Resolving a schema by reference rather than by name also fixes the agent HTTP
  surface. `agentCaller` and `agentStreamCaller` take the same payload but had to
  repeat the type literal verbatim in each generic position, because the extractor
  synthesised the schema name from the _function_ name and so recorded an
  `inputSchemaName` with no schema behind it whenever the two shared a named
  alias — every agent call through that alias failed with `MissingSchemaError`.
  One `AgentCall` schema now backs both.

  Where a payload's shape belongs to `@pikku/core` (`WorkflowRunStatus`,
  `FunctionCoverageReport`, `StubCall[]`) the generated function carries no
  `output` schema and the inspector infers it from the handler's return type;
  re-declaring a core type in zod would be a second definition free to drift.

  Upgrading rewrites the layout in place: codegen prunes the pre-directory copy of
  each scaffold file before it inspects the source tree, since the old flat file
  still wires the same routes and leaving it behind would wire everything twice.

  `@pikku/core` gains `hasScopes(required, held)`, the non-throwing counterpart to
  `verifyScopes`, and declares `auth` on `CoreSingletonServices` — the auth
  instance the generated `pikkuServices` wrapper already injected but never typed.
  A scope root declared twice (an addon and its host both contributing the same
  `admin` tree) now flattens to one entry per id instead of emitting it twice.

  BREAKING: there is no role fallback for the scope-gated capabilities. An app
  that relied on the old default must register a `ScopeService` and grant `admin`
  (or a narrower `admin:*` scope). Every gate fails closed and warns when no
  `ScopeService` is registered. `delegatedAuth`'s `defaultRole`/`mapRole` now
  grant a pikku role through the `ScopeService` instead of writing better-auth's
  `role` column, and the `credentialOAuth` platform user no longer sets `banned`.

  BREAKING: the console reads its user directory over the scaffolded
  `pikkuAdminListUsers` RPC (gated on `admin:users:list`, backed by better-auth's
  `$context.adapter`) instead of `client.admin.listUsers`, and
  `UsersTableUser`/`UsersTableLabels` no longer carry `role` — there is no role
  column to render. `@pikku/addon-console` no longer ships a `console:listUsers`
  function: user management is not the console's job, so a host that wants the
  Users page must enable `scaffold.userAdmin`.

- Updated dependencies [ae4f59a]
  - @pikku/core@0.12.67

## 0.12.18

### Patch Changes

- 416606c: `betterAuthStatelessSession` now catches a throwing `secrets.getSecret()` (e.g. during Next.js static export), logs a warning, and skips gracefully instead of crashing.
- 739c9f8: `betterAuthSession` now checks the live session, not the wire's stale snapshot, before re-resolving.

  The middleware skipped when a session was already present, but it read the wire's
  static `session` field — a snapshot taken at wire construction that a prior
  middleware's `setSession` never updates (that writes the session service). So when an
  app registered its own `betterAuthSession` first (e.g. to enrich the session with a
  role via `mapSession`, or to resolve impersonation) and the generated
  `betterAuthSession()` ran after it, the guard saw no session and re-resolved with the
  default map — clobbering the enriched session with a bare `{ userId }`. The guard now
  reads `getSession()`, so the second middleware correctly steps aside and the first
  middleware's session survives.

- c2a66dc: `credentialOAuthProviders` now skips an OAuth2 credential whose app secret is
  UNCONFIGURED (the secret does not exist yet) instead of throwing. Previously a
  single unconfigured provider — e.g. an installed addon's OAuth2 credential the
  operator has not set up (now that addon credential meta is merged into the
  consuming app's `CREDENTIAL_OAUTH2_CONFIGS`) — threw `Requested secret not
found` while building the auth instance, which took down the ENTIRE better-auth
  instance: every `getSession` and sign-up 500'd. Missing app secrets are logged
  at `warn` (pass the singleton `logger` as the optional third argument) and the
  provider is left out; a secret that IS present but malformed (no `clientId`)
  still throws as a genuine misconfiguration.
- 13474a6: feat: resolve session scopes from a registered ScopeService

  `betterAuthSession` and `betterAuthStatelessSession` now fill `session.scopes`
  from the registered `ScopeService` on every path — human, machine (API key), and
  impersonation. Because the session middleware already runs per request, a grant
  change takes effect on the next request with no re-login and nothing to
  invalidate.

  A `scopes` set by `mapSession`/`mapKey` is authoritative and is never widened,
  so an API key can be minted with narrower rights than the user who owns it.
  Resolution is inert when no `ScopeService` is registered.

- Updated dependencies [7ab5287]
- Updated dependencies [e86bc17]
- Updated dependencies [a9b96a0]
- Updated dependencies [3f7fc54]
- Updated dependencies [c478794]
- Updated dependencies [3f04ae4]
- Updated dependencies [90d9f04]
- Updated dependencies [cb079cc]
- Updated dependencies [cb079cc]
- Updated dependencies [0a7db82]
- Updated dependencies [981c4db]
- Updated dependencies [13474a6]
- Updated dependencies [5a2b0d5]
- Updated dependencies [13474a6]
- Updated dependencies [ee040dc]
- Updated dependencies [cb079cc]
- Updated dependencies [13474a6]
- Updated dependencies [9f0d0eb]
- Updated dependencies [13474a6]
- Updated dependencies [70fa400]
- Updated dependencies [7b2ea23]
- Updated dependencies [1dc77d5]
- Updated dependencies [416606c]
- Updated dependencies [d2a6eea]
- Updated dependencies [30e62ee]
  - @pikku/core@0.12.64

## 0.12.17

### Patch Changes

- ac4c3f4: Add the `delegatedAuth()` plugin: `POST /sign-in/delegated` verifies a user's existing credentials against an imported upstream API (via an `authenticate` callback), JIT-provisions a real user keyed by a `providerId: 'delegated'` account row, persists the upstream token per-user (`storeCredential`, before the session is minted), and refreshes name/role on every sign-in. Passwords are never stored.
- Updated dependencies [7b17b14]
- Updated dependencies [daec082]
- Updated dependencies [e0fd352]
  - @pikku/core@0.12.58

## 0.12.16

### Patch Changes

- bacd398: Add the `fabric()` auth plugin: `POST /sign-in/fabric` mints an app-admin session
  for a synthetic, `fabric: true` operator row (created with `role: 'admin'`) after
  verifying a short-lived RS256 token signed by the Fabric control plane (checked
  against a configured RSA public key, `fabric({ publicKey })`) — letting a Fabric
  operator administer a client app without being one of its real users, and without
  any per-environment shared secret. Verification uses WebCrypto so it runs in
  Cloudflare Workers. Mirrors `actor()`; use alongside `admin()`.

## 0.12.15

### Patch Changes

- bbbb196: Dev quick login for the console when running locally (#857). The better-auth
  catch-all handler now serves `<basePath>/dev/quick-login` when
  `PIKKU_DEV_QUICK_LOGIN` is set AND the request host is a loopback address:
  GET reports availability, POST idempotently seeds an `admin@pikku.dev` admin
  user and returns a signed-in session. `pikku serve` / `pikku dev` enable the
  flag by default (set `PIKKU_DEV_QUICK_LOGIN=false` to opt out), and the
  console login screen shows a one-click "Quick login as admin@pikku.dev"
  button whenever a local server advertises the endpoint.
- 472a349: Rename the userflow concept to scenario (#862). `pikkuUserFlow` becomes `pikkuScenario`, `pikku userflow run/list` becomes `pikku scenario run/list`, the workflow meta flag `userFlow` becomes `scenario`, actor types are now `ScenarioActor`/`ScenarioActors`/`ScenarioActorConfig` (`createHttpScenarioActors`), pikku.config.json's `userFlows` key becomes `scenarios`, the generated actors file is `pikku-scenario-actors.gen.ts` (`createScenarioActors`), the actor sign-in secret env var is `SCENARIO_ACTOR_SECRET`, and the console's User Flows view is now Scenarios.
- Updated dependencies [61c9ce9]
- Updated dependencies [f1f39f8]
- Updated dependencies [c45e98d]
- Updated dependencies [472a349]
  - @pikku/core@0.12.52

## 0.12.14

### Patch Changes

- 5f2c566: Better Auth actor plugin for user flows: `actor({ secret })` adds an `actor`
  boolean column on `user` and a `POST /sign-in/actor` endpoint (`{ email,
secret }`, constant-time compare). Actor rows are auto-created on first
  sign-in; a real (non-actor) user can never be impersonated with the secret.
  The flag propagates into the pikku core session (`CoreUserSession.actor`) via
  both `betterAuthSession` and `betterAuthStatelessSession`, so audits and
  analytics can address synthetic traffic.
- Updated dependencies [5f2c566]
- Updated dependencies [8dfddc3]
  - @pikku/core@0.12.48

## 0.12.13

### Patch Changes

- 41ce2cb: Upgrade to TypeScript 6 and raise the minimum Node.js version to 22.

  All packages now build against `typescript@^6.0.3` and declare `engines.node >= 22`. Internal tooling (`ts-json-schema-generator`, `zod-to-ts`) was bumped to TypeScript 6-compatible releases.

- Updated dependencies [41ce2cb]
  - @pikku/core@0.12.44

## 0.12.12

### Patch Changes

- a3f55de: Add an optional `impersonation` config to `betterAuthSession` (and the stateless variant). When configured, a request carrying the impersonation header (default `x-pikku-impersonate-user-id`) and passing the `canImpersonate` gate resolves the session as the target user via `loadUser`; unknown targets fall back to the real caller with a warning, self-impersonation is a no-op, and the header is inert when impersonation is not configured. Lets an admin act as another user without a bespoke middleware.

## 0.12.11

### Patch Changes

- 7d959ed: fix(better-auth): stop swallowing `mapSession` assertion errors

  `betterAuthSession` and `betterAuthStatelessSession` wrapped the session **read**
  and the caller's **`mapSession`** call in one `try/catch` that downgraded any
  throw to a `logger.warn` and continued with no session. So a `mapSession` that
  deliberately throws — e.g. asserting a required `role` claim is present — was
  silently caught, leaving the request unauthenticated and producing a baffling
  403 on every gated route (the symptom: the user's role shows correctly in a
  direct `/get-session` read, yet authorized RPCs all 403).

  The read now lives in its own `try` (a genuine `getSession`/cookie failure is
  logged at `error` and re-thrown rather than masked), and `mapSession` runs
  outside it so its errors propagate. No more silent "no session".

## 0.12.10

### Patch Changes

- 7c0b318: feat(better-auth): rewrite auth cookies for cross-site (iframe) use when
  `AUTH_COOKIE_CROSS_SITE` is set.

  When an app runs embedded in a cross-site iframe (e.g. a preview where the
  top-level page and the app are different sites), a `SameSite=Lax` session cookie
  is silently dropped by the browser — sign-in "succeeds" but the next request
  arrives with no cookie, so the session never sticks.

  `createAuthHandler` now rewrites every `Set-Cookie` on the auth response to
  `SameSite=None; Secure; Partitioned` when `process.env.AUTH_COOKIE_CROSS_SITE`
  is `true`/`1`. This is the single point every better-auth cookie flows through
  (sign-in/up/out, OAuth callbacks, refresh — the session middlewares only read
  cookies), so no per-app config is needed. Only the embedding runtime sets the
  flag; deployed apps never do and keep the tighter `SameSite=Lax` default.

- Updated dependencies [f6adc1c]
  - @pikku/core@0.12.36

## 0.12.9

### Patch Changes

- ef50347: Tree-shake the better-auth server out of non-auth units.
  - `@pikku/better-auth`: add `betterAuthStatelessSession()` — a session middleware that verifies the signed better-auth cookie cache via `better-auth/cookies` (`getCookieCache`) using only `BETTER_AUTH_SECRET`, with no `services.auth()`, DB round-trip, or full server import. Mark the package `sideEffects: false` so unused barrel re-exports drop.
  - `@pikku/cli`: when `session.cookieCache` is enabled in the better-auth config, generate the stateless session middleware into a separate `auth-middleware.gen.ts` and wire it globally, keeping the full `/api/auth/**` server only in the auth unit. Deploy artifacts (esbuild metafile + sourcemap) are now off by default; `--debug-artifacts` re-enables them.
  - `@pikku/inspector`: ensure the orphan `auth-middleware.gen.ts` (imported by nothing) is still inspected so its global `addHTTPMiddleware('*')` registration is not dropped.

  Net effect: a non-auth unit carries ~22KB (cookie-verify floor) instead of the full ~1.25MB better-auth backend.

## 0.12.8

### Patch Changes

- c899301: Move Better Auth framework adapters into `@pikku/next` and the new `@pikku/tanstack-start` runtime package, while keeping generic auth-factory resolution in `@pikku/better-auth`.

## 0.12.7

### Patch Changes

- 2eaa9fd: feat(cli,better-auth): unified machine + human auth (pikku login + api-key)

  A single better-auth-backed model for authenticating CLIs and machines.
  - **Human**: `pikku login` / `logout` / `whoami` run a device-authorization flow
    and persist a session at `~/.pikku/session.json` (0600, keyed by base URL, with
    expiry).
  - **Machine**: `betterAuthSession()` gains a stateless api-key branch — it resolves
    scope via `verifyApiKey` (not `getSession`, which drops metadata) and is
    authoritative when the `x-api-key` header is present.
  - **Auto-wire**: generated channel CLI clients attach the credential on the WS
    upgrade handshake (`PIKKU_API_KEY` → `x-api-key`, else the stored token →
    `Bearer`), so `betterAuthSession` resolves before the channel opens.

  `@better-auth/api-key` is a separate official package (not in the better-auth
  plugins barrel); peer-requires `better-auth ^1.6.19`.

- Updated dependencies [2eaa9fd]
  - @pikku/core@0.12.34

## 0.12.6

### Patch Changes

- a027a8e: feat: emit auth provider + plugin metadata as `auth-meta.gen.json` for the console SSO page

  The enabled social providers and Better Auth plugins are now extracted statically
  and written to a generated `auth-meta.gen.json`, replacing the runtime
  `setAuthRegistry`/`getAuthRegistry` approach — so the console can show them without
  evaluating the Better Auth factory.
  - **inspector**: the `pikkuBetterAuth` inspector now reads the `plugins` array from
    the `betterAuth({ ... })` config and records each plugin id (the callee name of
    each `plugins: [organization(), bearer()]` entry) on the auth definition.
  - **cli**: `pikku auth` (and `pikku all`) emit `auth/pikku-auth-meta.gen.json` (path
    configurable via `authMetaJsonFile`) containing `basePath`, `hasCredentials`, the
    enabled `providers` (`id` + `displayName` + `secretId`), and the enabled `plugins`
    (`id` + `displayName`). The previous `setAuthRegistry(...)` runtime wiring is
    removed from the generated `auth.gen.ts`.
  - **better-auth**: exports a `PLUGIN_REGISTRY` and `pluginDisplayName(id)` helper so
    plugin ids resolve to human-readable names.
  - **core**: removes the unreleased `setAuthRegistry`/`getAuthRegistry` runtime auth
    registry (now superseded by `auth-meta.gen.json`).
  - **addon-console**: `getAuthProviders` reads `auth-meta.gen.json` and returns the
    configured providers, plugins, and `hasCredentials` flag.
  - **console**: the Auth Providers (SSO) page fetches `console:getAuthProviders` and
    marks each provider configured/unconfigured, lists email+password credentials as a
    provider, and shows the enabled Better Auth plugins.

- a027a8e: feat(auth): migrate auth integration from Auth.js to Better Auth

  The auth integration is now built on [Better Auth](https://better-auth.com)
  and ships as a single package, `@pikku/better-auth` (replacing the former
  `@pikku/auth-js`). There is exactly one auth package now.
  - `pikkuBetterAuth(async ({ secrets, variables }) => betterAuth({ ... }))` is the new
    single entry point. The CLI inspects the `betterAuth(...)` call and generates:
    - `auth.gen.ts` — a catch-all `${basePath}{/*splat}` HTTP route per method and
      a global `betterAuthSession({ auth })` middleware that bridges the Better
      Auth session into the Pikku wire session.
    - `auth-secrets.gen.ts` — `wireSecret(BETTER_AUTH_SECRET)` plus a
      `<PROVIDER>_OAUTH` secret for each configured social provider, and
      `wireVariable` for non-secret provider config (e.g. `MICROSOFT_TENANT_ID`,
      `COGNITO_DOMAIN`/`REGION`/`USER_POOL_ID`).
    - `auth.types.ts` — a typed `pikkuBetterAuth` re-export.
  - `add-auth` (inspector) walks into the `betterAuth(...)` options to discover the
    configured providers and required secrets/variables.
  - The auth secret is now auto-wired by codegen from `BETTER_AUTH_SECRET` — it no
    longer needs to be registered as a JWT signing key in `services.ts`.

  CLI fix included: scaffold files generated outside `srcDirectories` (e.g. an
  `auth.gen.ts` under a project's `pikku/` dir) are now added to the inspector's
  wiring files, so their routes and secret metadata are picked up. The generated
  wiring imports Pikku types via a resolved relative path instead of a hardcoded
  `#pikku` specifier, so templates without a `#pikku` import map type-check.

- Updated dependencies [a027a8e]
- Updated dependencies [a027a8e]
- Updated dependencies [a027a8e]
- Updated dependencies [a027a8e]
  - @pikku/core@0.12.32
