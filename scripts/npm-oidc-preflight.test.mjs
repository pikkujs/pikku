import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { listPublishablePackages } from './publishable-packages.mjs'
import {
  escapeName,
  exchange,
  findUnpublished,
  main,
} from './npm-oidc-preflight.mjs'

const ID_TOKEN = 'SECRET-ID-TOKEN'
const NPM_TOKEN = 'SECRET-NPM-TOKEN'
const env = {
  ACTIONS_ID_TOKEN_REQUEST_URL: 'https://actions.example/token?x=1',
  ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'request-token',
}

const json = (status, body) =>
  new Response(JSON.stringify(body), { status })

function fixture(packages) {
  const root = mkdtempSync(join(tmpdir(), 'preflight-'))
  for (const [dir, pkg] of Object.entries(packages)) {
    mkdirSync(join(root, 'packages', dir), { recursive: true })
    writeFileSync(
      join(root, 'packages', dir, 'package.json'),
      typeof pkg === 'string' ? pkg : JSON.stringify(pkg)
    )
  }
  return root
}

test('discovery skips private, nameless, unparseable and node_modules', () => {
  const root = fixture({
    b: { name: '@pikku/b', version: '1.0.0' },
    a: { name: '@pikku/a', version: '2.0.0' },
    priv: { name: '@pikku/priv', version: '1.0.0', private: true },
    nameless: { version: '1.0.0' },
    broken: '{ nope',
    'a/node_modules/dep': { name: 'dep', version: '1.0.0' },
  })
  assert.deepEqual(
    listPublishablePackages(root).map((p) => `${p.name}@${p.version}`),
    ['@pikku/a@2.0.0', '@pikku/b@1.0.0']
  )
})

test('escapeName matches npm-package-arg for scoped names', () => {
  assert.equal(escapeName('@pikku/core'), '@pikku%2fcore')
  assert.equal(escapeName('plain'), 'plain')
})

test('only packages whose version 404s are kept', async () => {
  const seen = []
  const fetchImpl = async (url) => {
    seen.push(url)
    return json(url.includes('/new/') || url.endsWith('%2fnew/1.0.0') ? 404 : 200, {})
  }
  const out = await findUnpublished(
    [
      { name: '@pikku/old', version: '1.0.0' },
      { name: '@pikku/new', version: '1.0.0' },
    ],
    fetchImpl
  )
  assert.deepEqual(out.map((p) => p.name), ['@pikku/new'])
  assert.equal(seen[0], 'https://registry.npmjs.org/@pikku%2fold/1.0.0')
})

test('an unexpected registry status is an error, not "published"', async () => {
  await assert.rejects(
    findUnpublished([{ name: 'x', version: '1.0.0' }], async () => json(503, {})),
    /503/
  )
})

function exchangeFetch({ exchangeStatus, exchangeBody }) {
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), init })
    if (String(url).startsWith('https://actions.example'))
      return json(200, { value: ID_TOKEN })
    return json(exchangeStatus, exchangeBody)
  }
  return { fetchImpl, calls }
}

test('a refused exchange becomes a REFUSED line carrying the registry message', async () => {
  const { fetchImpl, calls } = exchangeFetch({
    exchangeStatus: 404,
    exchangeBody: { message: 'No matching trusted publisher found' },
  })
  const r = await exchange(
    { name: '@pikku/react-email', version: '0.12.2' },
    { env, fetchImpl }
  )
  assert.equal(r.ok, false)
  assert.equal(
    r.line,
    'REFUSED @pikku/react-email@0.12.2: HTTP 404: No matching trusted publisher found'
  )
  assert.match(calls[0].url, /audience=npm%3Aregistry\.npmjs\.org/)
  assert.equal(
    calls[1].url,
    'https://registry.npmjs.org/-/npm/v1/oidc/token/exchange/package/@pikku%2freact-email'
  )
  assert.equal(calls[1].init.method, 'POST')
  assert.equal(calls[1].init.headers.Authorization, `Bearer ${ID_TOKEN}`)
})

test('an accepted exchange is OK and the tokens never appear in the line', async () => {
  const { fetchImpl } = exchangeFetch({
    exchangeStatus: 201,
    exchangeBody: { token: NPM_TOKEN },
  })
  const r = await exchange({ name: '@pikku/core', version: '1.0.0' }, { env, fetchImpl })
  assert.equal(r.ok, true)
  assert.equal(r.line, 'OK @pikku/core@1.0.0')
})

test('a network failure is reported without the request or its headers', async () => {
  const r = await exchange(
    { name: 'x', version: '1.0.0' },
    {
      env,
      fetchImpl: async () => {
        throw new Error('socket hang up')
      },
    }
  )
  assert.equal(r.ok, false)
  assert.match(r.line, /socket hang up/)
})

test('main: exits 2 outside GitHub Actions', async () => {
  const lines = []
  assert.equal(await main({ env: {}, log: (l) => lines.push(l) }), 2)
  assert.match(lines.join('\n'), /GitHub Actions/)
})

test('main: nothing unpublished exits 0 without any exchange', async () => {
  const root = fixture({ a: { name: '@pikku/a', version: '1.0.0' } })
  const lines = []
  const code = await main({
    env,
    root,
    fetchImpl: async () => json(200, {}),
    log: (l) => lines.push(l),
  })
  assert.equal(code, 0)
  assert.match(lines.join('\n'), /nothing for changeset publish to do/)
})

test('main: exits 1 when any exchange is refused and never prints tokens', async () => {
  const root = fixture({
    a: { name: '@pikku/a', version: '1.0.0' },
    b: { name: '@pikku/b', version: '1.0.0' },
  })
  const lines = []
  const fetchImpl = async (url) => {
    url = String(url)
    if (url.startsWith('https://actions.example')) return json(200, { value: ID_TOKEN })
    if (url.includes('/-/npm/v1/oidc/'))
      return url.endsWith('%2fa')
        ? json(201, { token: NPM_TOKEN })
        : json(401, { message: 'Trusted publisher mismatch' })
    return json(404, {})
  }
  const code = await main({ env, root, fetchImpl, log: (l) => lines.push(l) })
  const out = lines.join('\n')
  assert.equal(code, 1)
  assert.match(out, /OK @pikku\/a@1\.0\.0/)
  assert.match(out, /REFUSED @pikku\/b@1\.0\.0: HTTP 401: Trusted publisher mismatch/)
  assert.ok(!out.includes(ID_TOKEN) && !out.includes(NPM_TOKEN))
})
