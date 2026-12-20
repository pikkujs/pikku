# Pikku Machine Auth

## Contents

- [Human path — `pikku login`](#human-path-pikku-login)
- [Machine path — API keys](#machine-path-api-keys)
- [Scheduled service accounts](#scheduled-service-accounts)
- [Gotchas](#gotchas)

Unified authentication for humans **and** machines against a Pikku + better-auth
server. Two paths, two headers, one resolver:

| Caller                               | Credential                | Header                          | Obtained by                                           |
| ------------------------------------ | ------------------------- | ------------------------------- | ----------------------------------------------------- |
| **Human** (CLI, dev)                 | better-auth session token | `Authorization: Bearer <token>` | `pikku login` (device flow) → `~/.pikku/session.json` |
| **Machine** (agent, sandbox, worker) | scoped API key            | `x-api-key: <key>`              | `createApiKey` (server-side, at provision/spawn)      |

Both resolve to a Pikku `UserSession` through one middleware:
`betterAuthSession({ mapSession, apiKey: { mapKey } })`.

> The literal OAuth `client_credentials` grant is **not** implemented in
> better-auth's oidc-provider. The API Key plugin gives the same capability (a
> baked secret a service presents for scoped access), not the wire protocol.


## Human path — `pikku login`

```bash
pikku login --url https://app.example.com   # device-authorization flow
pikku whoami                                  # show current session + expiry
pikku logout                                  # remove stored session
```

`pikku login` runs the RFC 8628 device flow: it requests a code, opens the
browser to the verification URL, polls until you approve, then stores the
session token (keyed by base URL) at `~/.pikku/session.json` with its expiry.

**Server requirement** — enable the `deviceAuthorization` and `bearer` plugins:

```typescript
import { deviceAuthorization, bearer } from 'better-auth/plugins'

betterAuth({
  // ...
  plugins: [
    deviceAuthorization({ expiresIn: '5min', interval: '5s', schema: {} }),
    bearer(), // lets `Authorization: Bearer <session-token>` resolve a session
  ],
})
```

The browser approval is two steps the user's browser does automatically:
`GET /auth/device?user_code=XXXX` (claims the code while signed in) then
`POST /auth/device/approve`. The CLI only requests the code and polls
`POST /auth/device/token`.

## Machine path — API keys

Install the plugin (separate official package) and enable it:

```bash
yarn add @better-auth/api-key   # peer: better-auth ^1.6.19
```

```typescript
import { apiKey } from '@better-auth/api-key'

betterAuth({
  plugins: [
    apiKey({
      enableMetadata: true, // REQUIRED to store scope on the key
      enableSessionForAPIKeys: true, // lets a key resolve via getSession too
    }),
  ],
})
```

### Identity model

A **machine is an API key, not a throwaway user.** Keys are owned by a small set
of stable **service-user** identities you provision once (e.g. `orchestrator`,
`machine-agent`, `builder`, `sandbox-runtime`). Per-machine scope rides on the
key's `metadata`/`permissions`. A key requires a real owning user row — minting
one for a non-existent `userId` is created but will not resolve.

### Mint a scoped key (server-side, at spawn/provision)

```typescript
// `auth` is the better-auth instance (injected service)
const { key } = await auth.api.createApiKey({
  body: {
    userId: sandboxRuntimeUserId, // a stable service user
    name: `sandbox:${sandboxId}`,
    expiresIn: 60 * 60, // seconds
    metadata: { sandboxId }, // keep only STABLE ids here
    permissions: { sandbox: ['read', 'write'] },
  },
})
// inject `key` into the machine's env; it sends it as `x-api-key`.
```

Rotate by minting a new key and expiring/deleting the old (`deleteApiKey`);
multiple active keys per identity allow zero-downtime rotation.

### Resolve scope — `verifyApiKey`, not `getSession`

`getSession(x-api-key)` returns only a bare mock session **without** the
metadata. Scope must come from `verifyApiKey`, which returns
`{ valid, key: { userId, metadata, permissions } }`. The
`betterAuthSession` api-key branch does this for you:

```typescript
import { betterAuthSession } from '@pikku/better-auth'
import { addHTTPMiddleware } from '@pikku/core/http'

addHTTPMiddleware([
  betterAuthSession({
    // human path: getSession result -> app session
    mapSession: ({ user }) => ({ userId: user.id }),
    // machine path: verified key -> app session. `services` lets you resolve
    // CURRENT scope (e.g. look up the owning row) instead of trusting only the
    // baked metadata.
    apiKey: {
      header: 'x-api-key', // default
      mapKey: async (key, services) => {
        const sandboxId = key.metadata?.sandboxId
        if (!sandboxId) return null // reject
        const row = await services.kysely
          .selectFrom('sandboxInstance')
          .innerJoin('sandbox', 'sandbox.id', 'sandboxInstance.sandboxId')
          .select(['sandbox.orgId', 'sandbox.projectId'])
          .where('sandboxInstance.sandboxId', '=', sandboxId)
          .where('sandboxInstance.stoppedAt', 'is', null)
          .executeTakeFirst()
        if (!row) return null
        return { userId: sandboxId, orgId: row.orgId, role: 'sandbox' }
      },
    },
  }),
])
```

When the api-key header is present it is authoritative — the middleware never
falls through to `getSession` (a bare mock session would shadow the scoped one).
When it is absent, the human `getSession` path runs as normal. Either way the
middleware bails out entirely if a session is already set, and it checks the
_live_ session rather than the wire's construction-time snapshot, so it can't
clobber one an earlier middleware resolved.

### Restricting a key below its owner

Set `scopes` on the session `mapKey` returns and that set is **authoritative** —
including an empty one. It is never widened back out to everything the owning
service user holds:

```typescript
mapKey: async (key) => ({
  userId: 'sandbox-runtime',
  scopes: ['sandbox:read'], // this key can do only this
})
```

Leave `scopes` unset for a key that acts with its owner's full rights. This is
what makes one stable service user safely able to own keys of very different
power — the restriction lives on the key, not on a proliferation of identities.

### Failure handling is deliberately split

A key that fails to verify is logged and treated as an ordinary "not
authenticated" — an unusable credential is not an outage. A failure _inside_
`mapKey` (your scope store is down) propagates as a real error instead. That
asymmetry is on purpose: a scope lookup that silently failed would serve the
request anonymously, which is exactly the wrong direction to fail in.

### `betterAuthStatelessSession` has no machine path

The lean cookie-cache middleware (`betterAuthStatelessSession` — no
`services.auth()`, no DB) handles only the human path. Machine auth needs
`betterAuthSession`, because `verifyApiKey` is a server call there is no
stateless equivalent of. Both accept an `impersonation` option.

### WebSocket channels authenticate on the upgrade handshake

Generated channel CLI clients attach the credential as a connection header
(`x-api-key` for `PIKKU_API_KEY`, else `Authorization: Bearer` from
`~/.pikku/session.json`). The `@pikku/ws` server copies the upgrade-request
headers into the channel's `http.request` and runs the inherited HTTP `*`
middleware during `runUpgradeMiddleware`, so `betterAuthSession` resolves the
session before the channel opens. For this to work the app must register
`betterAuthSession` via `addHTTPMiddleware([...])` (the `*` group) — not only on
specific routes — so it is inherited into the channel upgrade. Browser clients
cannot set WebSocket headers, so header-auth only covers the Node CLI path; a
browser channel needs a query-param/subprotocol vector instead.

## Scheduled service accounts

For a scheduler using `serviceAccount`, add `pikkuMachineUser({ serviceAccounts: true })`
to Better Auth. Generate and migrate the stage database. After syncing system roles,
apply the reviewed declarations in an administrative deployment step.

```ts
import { provisionServiceAccounts } from '@pikku/better-auth'
import { SERVICE_ACCOUNTS } from '#pikku/scopes/pikku-roles.gen.js'

await provisionServiceAccounts(await services.auth(), services.scopeService, SERVICE_ACCOUNTS)
```

Reapplying the same deployment preserves revoked assignments. Removing a
declaration disables its automation identity. Every workflow execution
rechecks the initiating schedule, account and current grants. The scheduler
requires neither a human login nor an API key.

External credentials are opt-in. Keep the two switches off for internal tasks.

```ts
defineServiceAccount({
  'external-sales': { roles: ['accountant'], apiKeys: true, oauth: true },
})
```

For keys, install Better Auth's API key plugin and use `betterAuthSession`
with `apiKey.mapKey` returning the verified key's `referenceId` as `userId`.
Use the admin addon's `createUserApiKey` to issue the key. Its optional
`scopes` cap defaults to the current grant. An empty list grants no scopes.
The middleware intersects that cap with the mapped scopes and live role grants.

For client credentials, configure the local Better Auth OAuth provider, JWT
plugin and `betterAuthOAuthAccessToken` with the stage issuer and audience.
Authorise a confidential client for the desired client credentials scopes.
Bind it in this stage through the admin addon. Pass `null` to remove the binding.

```ts
await rpc.invoke('admin:bindOAuthServiceAccount', {
  clientId,
  serviceAccount: 'external-sales',
})
```

Obtain a fresh token after binding. The client must still be enabled and
its allowed scopes cap the token's current project authority. Client ownership
does not confer a service account binding.

## Gotchas

- `apiKey()` rejects `metadata` unless `enableMetadata: true`.
- `deviceAuthorization()` requires a `schema` option (pass `schema: {}`).
- Keep the two paths on **different headers** — `x-api-key` (machine) vs
  `Authorization: Bearer` (human). One header for both reintroduces ambiguity.
- The `apikey` table is plugin-contributed — add the SQL migration + regen types.
- `~/.pikku/session.json` is written `0600` and stores the token + expiry; the
  CLI uses the expiry to detect when a re-login is needed.
