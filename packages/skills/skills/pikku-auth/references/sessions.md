# Pikku Security (Authentication & Sessions)

## Contents

- [Session Management](#session-management)
- [Built-in Auth Strategies](#built-in-auth-strategies)
- [Complete Example](#complete-example)

## Session Management

Every Pikku session needs a non-blank string `userId` from the verified caller.
Keep `orgId` optional. A service account uses its own ID and can also carry its
logical `serviceAccount` name. A user ID alone does not prove a human login.
For anonymous calls leave the session absent. When mapping a key, token or
stored session, reject an unresolved identity before calling a session setter.

`session`, `setSession` and `clearSession` live on the **wire** — the function's
third argument — not on services. `setSession`/`clearSession` may be async
(cookie and session-store backends write on the way out), so await them.

`setSession` means the same in middleware and in a function body: it signs the
caller in — the session is marked changed, so `authCookie` re-issues the cookie,
and it is written to the session store under its `userId`. Middleware that only
works out who the caller is from a credential it was handed (a cookie, a bearer
token, an API key) calls `setInitialSession` instead: the function sees that
session, but nothing is persisted and no cookie is re-issued. Calling
`setSession` there would rewrite the cookie and the store on every request.

```typescript
// Read session in pikkuFunc (session guaranteed to exist)
const getProfile = pikkuFunc({
  func: async ({ db }, _data, { session }) => {
    return await db.getUser(session.userId)
  },
})

// Set session (e.g., after login)
const login = pikkuFunc({
  auth: false,
  func: async ({ jwt, db }, { email, password }, { setSession }) => {
    const user = await db.verifyCredentials(email, password)
    await setSession({ userId: user.id })
    return { token: jwt.sign({ userId: user.id }) }
  },
})

// Clear session (logout)
const logout = pikkuFunc({
  func: async ({}, _data, { clearSession }) => {
    await clearSession()
  },
})
```

`login` is `auth: false` because the caller has no session yet — a `pikkuFunc`
with the default `auth` would be rejected before its body ever ran.

## Built-in Auth Strategies

Apply these via `addHTTPMiddleware` in a wirings file:

```typescript
import { authBearer, authCookie, authAPIKey } from '#pikku/middleware'
import { addHTTPMiddleware } from '#pikku/middleware'

// JWT bearer token — reads Authorization header
addHTTPMiddleware('*', [authBearer()])

// Cookie-based sessions — re-issues the cookie when the session changes
addHTTPMiddleware('*', [
  authCookie({
    name: 'session',
    expiresIn: { value: 30, unit: 'day' },
    options: { sameSite: 'strict' },
  }),
])

// API key — from x-api-key header or ?apiKey= query param
addHTTPMiddleware('*', [authAPIKey({ source: 'all' })])
```

All three share the same escape hatch: they do nothing when there is no HTTP
request, or when a session is already set. That is what lets you stack several —
whichever runs first and finds a credential wins, and the rest step aside — and
it is also why none of them authenticate a queue job, a scheduled task or a
channel message. Those need a session set another way.

Each decodes its credential with the `jwt` service; without one registered, they
silently authenticate nobody.

**`authBearer` in static-token mode.** Passing `token` switches it from decoding
a JWT to comparing (in constant time) against a fixed value — the shape to use
for a service-to-service caller or a demo:

```typescript
authBearer({
  token: {
    secretId: 'AGENT_DEMO_TOKEN', // or: value: 'literal-token'
    userSession: { userId: 'demo-user' },
  },
})
```

An unset secret leaves the middleware inert rather than erroring, so a template
that ships this is safe until someone provides the secret. A malformed
`Authorization` header (no `Bearer ` scheme) throws `InvalidSessionError` in
either mode.

**`authBearer` with a custom verifier.** Pass `verify` to look an opaque,
hashed or revocable token up yourself (for example a remote addon host checking
its own token table). It receives the raw token and the singleton services and
returns the session, or `null` to refuse:

```typescript
authBearer({
  verify: async (token, { kysely }) => {
    const row = await findActiveTokenByHash(kysely, sha256(token))
    return row ? { userId: row.userId, scopes: row.scopes } : null
  },
})
```

It fails closed: `null` or a throw answers 401 (`InvalidSessionError`) rather
than falling through as anonymous, and the thrown error is not passed on, so it
cannot leak the token. Pikku never logs the token; do not log it in the
verifier. `verify` cannot be combined with `token`; without either, behaviour is
unchanged.

**`authCookie` options.** `name`, `expiresIn` and `options` are all part of the
config; `options` merges over the defaults `{ httpOnly: true, secure: true,
sameSite: 'lax', path: '/' }`, so only override what you need. The cookie is
re-issued after the request only when the session actually changed, which is how
a rolling session extends itself without writing a `Set-Cookie` on every
response.

## Complete Example

```typescript
// permissions.ts
import { pikkuAuth, pikkuPermission } from '#pikku/auth'

export const isVerified = pikkuAuth(
  async (_services, session) => !!session.emailVerified
)

// wirings/auth.wiring.ts
import { authCookie } from '#pikku/middleware'
import { addHTTPMiddleware } from '#pikku/middleware'

addHTTPMiddleware('*', [
  authCookie({
    name: 'session',
    expiresIn: { value: 30, unit: 'day' },
    options: {},
  }),
])

// functions/auth.functions.ts
export const login = pikkuFunc({
  auth: false,
  func: async ({ jwt, db }, { email, password }, { setSession }) => {
    const user = await db.verifyCredentials(email, password)
    await setSession({ userId: user.id })
    return { token: jwt.sign({ userId: user.id }) }
  },
})

export const logout = pikkuFunc({
  func: async ({}, _data, { clearSession }) => {
    await clearSession()
  },
})
```
