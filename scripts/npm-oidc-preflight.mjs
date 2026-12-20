#!/usr/bin/env node
// Before `changeset publish`, performs npm's trusted-publishing (OIDC) token
// exchange for every package it is about to publish, and fails with the
// registry's own reason for each one that is refused.
//
// Why: when the exchange fails, npm logs the registry's reason at `verbose`
// only and then publishes with no credentials, so the run shows nothing but
// `ENEEDAUTH: This command requires you to be logged in`. This does the same two
// requests as npm's lib/utils/oidc.js and prints the reason that npm hides.
//
// Only runs inside GitHub Actions with `id-token: write`. The id token and the
// npm token the exchange returns are never printed, logged or written: the id
// token goes straight into one Authorization header and the exchanged token is
// never read, only the response status and, on refusal, its `message`.
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { listPublishablePackages } from './publishable-packages.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
export const REGISTRY = 'https://registry.npmjs.org'
const AUDIENCE = 'npm:registry.npmjs.org'

// What npm-package-arg calls `escapedName`: `@scope/name` -> `@scope%2fname`.
export const escapeName = (name) => name.replace('/', '%2f')

/** Packages whose current version is not on the registry: what `changeset publish` will try. */
export async function findUnpublished(packages, fetchImpl = fetch) {
  const unpublished = []
  for (const pkg of packages) {
    if (!pkg.version) continue
    const res = await fetchImpl(
      `${REGISTRY}/${escapeName(pkg.name)}/${pkg.version}`,
      { headers: { Accept: 'application/json' } }
    )
    await res.body?.cancel?.()
    if (res.status === 404) unpublished.push(pkg)
    else if (!res.ok)
      throw new Error(
        `Registry answered ${res.status} for ${pkg.name}@${pkg.version}; cannot tell whether it is published`
      )
  }
  return unpublished
}

async function messageOf(res) {
  const text = await res.text().catch(() => '')
  try {
    const body = JSON.parse(text)
    if (typeof body?.message === 'string') return body.message
    if (typeof body?.error === 'string') return body.error
  } catch {}
  return text.slice(0, 300) || '(no body)'
}

/** Steps 1 and 2 of npm's exchange. Resolves to the line to print and whether it was accepted. */
export async function exchange(
  pkg,
  { env = process.env, fetchImpl = fetch } = {}
) {
  const label = `${pkg.name}@${pkg.version}`
  try {
    const url = new URL(env.ACTIONS_ID_TOKEN_REQUEST_URL)
    url.searchParams.append('audience', AUDIENCE)
    const idRes = await fetchImpl(url.href, {
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}`,
      },
    })
    if (!idRes.ok)
      return {
        ok: false,
        line: `REFUSED ${label}: GitHub would not mint an id token (HTTP ${idRes.status}): ${await messageOf(idRes)}`,
      }
    const idToken = (await idRes.json())?.value
    if (!idToken)
      return {
        ok: false,
        line: `REFUSED ${label}: GitHub's id token response had no value`,
      }

    const res = await fetchImpl(
      `${REGISTRY}/-/npm/v1/oidc/token/exchange/package/${escapeName(pkg.name)}`,
      {
        method: 'POST',
        headers: { Accept: 'application/json', Authorization: `Bearer ${idToken}` },
      }
    )
    if (!res.ok)
      return {
        ok: false,
        line: `REFUSED ${label}: HTTP ${res.status}: ${await messageOf(res)}`,
      }
    // The exchanged npm token is in this body. Discard it unread.
    await res.body?.cancel?.()
    return { ok: true, line: `OK ${label}` }
  } catch (error) {
    // `error.message` only: never the request, which carries the bearer token.
    return {
      ok: false,
      line: `REFUSED ${label}: request failed: ${error?.message ?? error}`,
    }
  }
}

export async function main({
  env = process.env,
  root = ROOT,
  fetchImpl = fetch,
  log = console.log,
} = {}) {
  if (!env.ACTIONS_ID_TOKEN_REQUEST_URL || !env.ACTIONS_ID_TOKEN_REQUEST_TOKEN) {
    log(
      'ACTIONS_ID_TOKEN_REQUEST_URL is not set: this only runs in a GitHub Actions job with `permissions: id-token: write`.'
    )
    return 2
  }
  const packages = listPublishablePackages(root)
  if (packages.length === 0) {
    log('No publishable packages found.')
    return 1
  }
  const unpublished = await findUnpublished(packages, fetchImpl)
  if (unpublished.length === 0) {
    log('Every package is already on the registry: nothing for changeset publish to do.')
    return 0
  }
  log(`${unpublished.length} package(s) to publish; checking the OIDC exchange for each.`)
  let refused = 0
  for (const pkg of unpublished) {
    const result = await exchange(pkg, { env, fetchImpl })
    log(result.line)
    if (!result.ok) refused++
  }
  if (refused > 0) {
    log(`${refused} of ${unpublished.length} refused: changeset publish would fail on those with ENEEDAUTH.`)
    return 1
  }
  return 0
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(await main())
}
