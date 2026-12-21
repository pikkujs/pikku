import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, test } from 'node:test'
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addBackend } from '../../../src/utils/backend-scaffold.js'
import { enableProjectAuth } from '../../../src/utils/enable-project-auth.js'
import {
  enableAnalytics,
  enableEvents,
  enableWorkflow,
} from '../../../src/functions/commands/enable.js'

let root: string
const config = 'pikku.config.json'
const src = 'packages/functions/src'
const auth = src + '/auth.ts'
const analytics = src + '/definitions/analytics.ts'
const manifest = 'packages/functions/package.json'
const read = (file: string) => readFileSync(join(root, file), 'utf8')
const write = (file: string, value: string) =>
  writeFileSync(join(root, file), value)

async function run(command: typeof enableAnalytics) {
  const messages: string[] = []
  await command.func(
    {
      config: { configDir: root, ...JSON.parse(read(config)) },
      logger: { info: (message: string) => messages.push(message) },
    } as any,
    undefined,
    {} as any
  )
  return messages.join('\n')
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'pikku-enable-'))
  write('package.json', '{"name":"example","private":true}')
  write(config, '{"frontends":{"store":{"cwd":"apps/store"}}}')
})
afterEach(() => rmSync(root, { force: true, recursive: true }))

describe('enable on demand', () => {
  test('a frontend-only project stays frontend-only', async () => {
    const before = read(config)
    await assert.rejects(enableProjectAuth(root, 'google'), /backend new/)
    await assert.rejects(run(enableAnalytics), /backend new/)
    assert.equal(existsSync(join(root, 'packages')), false)
    assert.equal(read(config), before)
  })

  test('Google alone does not install email login or create pages', async () => {
    addBackend(root, 'api')
    const before = read(config)
    await enableProjectAuth(root, 'google')
    const file = read(auth)
    assert.match(file, /pikkuBetterAuth\(/)
    assert.match(file, /getSecret\('BETTER_AUTH_SECRET'\)/)
    assert.match(file, /getSecret\('GOOGLE_OAUTH'\)/)
    assert.match(file, /disableSignUp: true/)
    assert.doesNotMatch(file, /emailAndPassword/)
    const deps = JSON.parse(read(manifest)).dependencies
    assert.ok(deps['better-auth'] && deps['@pikku/better-auth'])
    assert.equal(read(config), before)
    assert.equal(existsSync(join(root, 'apps')), false)
  })

  test('providers are additive, repeatable and closed to sign-up', async () => {
    addBackend(root, 'api')
    await enableProjectAuth(root, 'email-password')
    assert.doesNotMatch(read(auth), /GOOGLE_OAUTH/)
    assert.match(
      read(auth),
      /emailAndPassword: { enabled: true, disableSignUp: true }/
    )
    await enableProjectAuth(root, 'google,email-password')
    const both = read(auth)
    assert.match(both, /GOOGLE_OAUTH/)
    assert.match(both, /emailAndPassword/)
    await enableProjectAuth(root, 'google')
    assert.equal(read(auth), both)
  })

  test('invalid providers, non-SQLite and custom auth never modify the package', async () => {
    addBackend(root, 'api')
    const before = read(manifest)
    for (const invalid of [
      undefined,
      '',
      'google,',
      'email',
      'not-a-provider',
    ]) {
      await assert.rejects(enableProjectAuth(root, invalid), /--providers/)
    }
    const original = read(config)
    write(config, original.replace('"sqlite"', '"postgres"'))
    await assert.rejects(enableProjectAuth(root, 'google'), /SQLite/)
    write(config, original)
    write(
      src + '/other.ts',
      'export const other = pikkuBetterAuth(() => custom())'
    )
    await assert.rejects(
      enableProjectAuth(root, 'google'),
      /custom authentication/
    )
    assert.equal(existsSync(join(root, auth)), false)
    write(auth, '// User-owned file')
    await assert.rejects(
      enableProjectAuth(root, 'google'),
      /custom authentication/
    )
    assert.equal(read(auth), '// User-owned file')
    assert.equal(read(manifest), before)
  })

  test('analytics declares one event and explains optional React wiring on repeated runs', async () => {
    addBackend(root, 'api')
    const first = await run(enableAnalytics)
    const source = read(analytics)
    assert.match(source, /defineAnalyticsEvents\(/)
    assert.match(first, /analytics.event\('page_viewed', { path: routeId }\)/)
    assert.equal(JSON.parse(read(config)).scaffold.analytics, true)
    const repeated = await run(enableAnalytics)
    assert.equal(read(analytics), source)
    for (const message of [first, repeated]) {
      assert.match(message, /pikku all/)
      assert.match(message, /pikku db generate.*Review.*pikku db migrate/)
      assert.match(message, /createAnalytics<AnalyticsEvent>/)
      assert.match(message, /CORS_ORIGINS/)
      assert.match(message, /PikkuProvider/)
      assert.match(message, /usePikkuAnalytics<AnalyticsEvent>/)
    }
  })

  test('keeps existing declarations, flags, output paths and custom options', async () => {
    addBackend(root, 'api')
    write(
      src + '/metrics.ts',
      'export const metrics = defineAnalyticsEvents({})'
    )
    const options = {
      analytics: { originLock: false },
      events: { path: 'src/own-events.ts' },
      workflow: true,
    }
    const original = JSON.stringify({
      ...JSON.parse(read(config)),
      scaffold: options,
    })
    write(config, original)
    assert.doesNotMatch(await run(enableAnalytics), /page_viewed/)
    await run(enableEvents)
    await run(enableWorkflow)
    assert.equal(read(config), original)
    assert.equal(existsSync(join(root, analytics)), false)
  })
})
