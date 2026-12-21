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
import { enableAuth } from '../../../src/functions/commands/enable-auth.js'
import {
  enableAI,
  enableAgent,
  enableAnalytics,
  enableEvents,
  enableMeshRpc,
  enableRemoteJobs,
  enableRpc,
  enableScenarios,
  enableWebhook,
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

async function run(
  command: typeof enableAnalytics | typeof enableAuth,
  providers?: string
) {
  const messages: string[] = []
  const services = {
    config: { configDir: root, ...JSON.parse(read(config)) },
    getInspectorState: async () => ({ analytics: [] }),
    logger: { info: (message: string) => messages.push(message) },
  } as any
  if (command === enableAuth) {
    await enableAuth.func(services, { providers }, {} as any)
  } else {
    await command.func(services, undefined, {} as any)
  }
  return messages.join('\n')
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'pikku-enable-'))
  write('package.json', '{"name":"example","private":true}')
  write(config, '{"frontends":{"store":{"cwd":"apps/store"}}}')
})
afterEach(() => rmSync(root, { force: true, recursive: true }))

describe('enable on demand', () => {
  for (const [command, key, usage] of [
    [enableRpc, 'rpc', 'POST /v1/rpc/:rpcName'],
    [enableAI, 'ai', '@pikku/addon-ai'],
    [enableAgent, 'agent', 'POST /v1/rpc/agent/:agentName'],
    [enableScenarios, 'scenarios', 'pikku scenario run local --coverage'],
    [enableWorkflow, 'workflow', '/workflow/:workflowName/status/:runId'],
    [enableEvents, 'events', 'pikkuSubscribeFunc'],
    [enableMeshRpc, 'meshRpc', 'PIKKU_MESH_SECRET'],
    [enableRemoteJobs, 'remoteJobs', 'PIKKU_DISPATCH_SECRET'],
    [enableWebhook, 'webhook', 'webhookService.send'],
  ] as const) {
    test(`${key} prints usage after setup and on a read-only repeat`, async () => {
      addBackend(root, 'api')
      write(
        config,
        JSON.stringify({ ...JSON.parse(read(config)), globalHTTPPrefix: '/v1' })
      )
      const first = await run(command)
      assert.ok(first.includes(`Enabled scaffold.${key}`))
      assert.ok(first.includes(usage))
      assert.match(first, /pikku all/)
      const project = JSON.parse(read(config))
      assert.equal(project.scaffold[key], true)
      project.scaffold[key] = { path: 'src/custom.ts' }
      const original = JSON.stringify(project)
      write(config, original)
      const repeat = await run(command)
      assert.match(repeat, /already enabled/)
      assert.equal(
        repeat.slice(repeat.indexOf('\n')),
        first.slice(first.indexOf('\n'))
      )
      assert.equal(read(config), original)
    })
  }

  test('auth prints the same provider-specific usage without editing on repeat', async () => {
    addBackend(root, 'api')
    const first = await run(enableAuth, 'google')
    assert.match(first, /configured for google/)
    assert.match(first, /GOOGLE_OAUTH/)
    assert.match(first, /get-session/)
    const source = read(auth)
    const pkg = read(manifest)
    for (const providers of ['google', undefined]) {
      const repeat = await run(enableAuth, providers)
      assert.match(repeat, /already enabled for google/)
      assert.equal(
        repeat.slice(repeat.indexOf('\n')),
        first.slice(first.indexOf('\n'))
      )
      assert.equal(read(auth), source)
      assert.equal(read(manifest), pkg)
    }
    assert.match(
      await run(enableAuth, 'email-password'),
      /configured for google, email-password/
    )
  })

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
    const help = await run(enableAuth)
    assert.match(help, /already enabled with a custom definition/)
    assert.match(help, /pikku all/)
    assert.doesNotMatch(help, /Public sign-up is disabled/)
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
    assert.match(repeated, /already enabled/)
    assert.ok(first.endsWith(repeated.slice(repeated.indexOf('\n'))))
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

  test('analytics trusts inspector declarations and reports the prefixed route on repeat', async () => {
    addBackend(root, 'api')
    const settings = JSON.parse(read(config))
    settings.globalHTTPPrefix = '/api'
    settings.scaffold.analytics = false
    write(config, JSON.stringify(settings))
    write(
      src + '/metrics.ts',
      "import { defineAnalyticsEvents as define } from '@pikku/core/analytics'\nexport const events = define({})"
    )
    let inspected = 0
    await enableAnalytics.func(
      {
        config: { configDir: root, ...settings },
        logger: { info: () => {} },
        getInspectorState: async (...args: boolean[]) => {
          assert.deepEqual(args, [false, false, false, true])
          inspected++
          return { analytics: [{}] }
        },
      } as any,
      undefined,
      {} as any
    )
    assert.equal(inspected, 1)
    assert.ok(!existsSync(join(root, analytics)))
    const repeat = await run(enableAnalytics)
    assert.match(repeat, /already enabled/)
    assert.match(repeat, /POST \/api\/analytics/)
    assert.match(repeat, /apiUrl\(\) \+ '\/api\/analytics'/)
  })

  test('a declaration in a comment or excluded test does not suppress the sample', async () => {
    addBackend(root, 'api')
    write(src + '/todo.ts', '// TODO defineAnalyticsEvents({})')
    write(
      src + '/metrics.test.ts',
      'export const metrics = defineAnalyticsEvents({})'
    )
    await run(enableAnalytics)
    assert.match(read(analytics), /page_viewed/)
  })

  test('refuses to create an ignored analytics sample or leave the feature enabled', async () => {
    addBackend(root, 'api')
    const before = JSON.stringify({
      ...JSON.parse(read(config)),
      ignoreFiles: ['**/analytics.ts'],
    })
    write(config, before)
    await assert.rejects(run(enableAnalytics), /ignoreFiles/)
    assert.equal(read(config), before)
    assert.ok(!existsSync(join(root, analytics)))
  })

  test('analytics help does not recreate a removed sample on an enabled project', async () => {
    addBackend(root, 'api')
    await run(enableAnalytics)
    rmSync(join(root, analytics))
    const repeat = await run(enableAnalytics)
    assert.match(repeat, /already enabled/)
    assert.match(repeat, /defineAnalyticsEvents/)
    assert.doesNotMatch(repeat, /page_viewed/)
    assert.equal(existsSync(join(root, analytics)), false)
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
