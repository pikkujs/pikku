import { beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  addFunction,
  runPikkuFunc,
} from '../../../src/function/function-runner.js'
import { pikkuState, resetPikkuState } from '../../../src/pikku-state.js'
import { LocalSecretService } from '../../../src/services/local-secrets.js'
import { LocalVariablesService } from '../../../src/services/local-variables.js'
import type { CoreSingletonServices } from '../../../src/types/core.types.js'
import { wireRemoteAddon } from '../../../src/wirings/addon/wire-remote-addon.js'
import { wireAddon } from '../../../src/wirings/addon/wire-addon.js'

const CALLER = '@addon/caller'
const CALLED = '@addon/called'
const logger = { info() {}, warn() {}, error() {}, debug() {} }
const kysely = { database: 'the app' }

type Seen = { database: unknown; own: string; foreign: string }

/** See `an-addon-calls-another-with-the-apps-services.md`. */
describe('an addon called by another addon', () => {
  let app: CoreSingletonServices

  const define = (packageName: string, name: string, func: unknown) => {
    pikkuState(packageName, 'function', 'meta')[name] = {
      pikkuFuncId: name,
      inputSchemaName: null,
      outputSchemaName: null,
      sessionless: true,
    } as never
    pikkuState(packageName, 'rpc', 'meta')[name] = name as never
    addFunction(name, { auth: false, func } as never, packageName)
  }

  const run = (packageName: string, name: string) =>
    runPikkuFunc('rpc', name, name, {
      singletonServices: app,
      data: () => ({}),
      wire: { pikkuUserId: 'user-1' },
      auth: false,
      packageName,
    } as never) as Promise<Seen>

  beforeEach(() => {
    resetPikkuState()
    app = {
      config: {},
      logger,
      kysely,
      variables: new LocalVariablesService({}),
      secrets: new LocalSecretService(
        new LocalVariablesService({ CALLER_KEY: 'a', CALLED_KEY: 'b' })
      ),
    } as never
    pikkuState(null, 'package', 'singletonServices', app)
    wireAddon({
      name: 'caller',
      package: CALLER,
      uses: { called: 'called', keyed: 'keyed', far: 'far' },
    })
    wireAddon({ name: 'called', package: CALLED })
    pikkuState(CALLER, 'package', 'declaredSecrets', ['CALLER_KEY'] as never)
    pikkuState(CALLED, 'package', 'declaredSecrets', ['CALLED_KEY'] as never)

    // As a real factory does: it returns its own services, not what it was given.
    pikkuState(CALLER, 'package', 'factories', {
      createSingletonServices: async (
        _config: unknown,
        { secrets }: CoreSingletonServices
      ) => ({ logger, secrets }),
    } as never)
    pikkuState(CALLED, 'package', 'factories', {
      createSingletonServices: async (
        _config: unknown,
        existing: CoreSingletonServices & { kysely?: unknown }
      ) => {
        if (!existing.kysely) throw new Error('needs the host database')
        const { secrets } = existing
        const keys = {
          read: (name: string) =>
            Promise.resolve()
              .then(() => secrets.getSecret(name))
              .then(
                (secret) => secret.reveal(),
                () => 'denied'
              ),
        }
        return { logger, database: existing.kysely, keys }
      },
    } as never)

    define(
      CALLER,
      'ask',
      async (_services: unknown, _data: unknown, wire: any) =>
        wire.rpc.invoke('called:answer', {})
    )
    define(
      CALLED,
      'answer',
      async ({
        database,
        keys,
      }: {
        database: unknown
        keys: { read(name: string): Promise<string> }
      }) => ({
        database,
        own: await keys.read('CALLED_KEY'),
        foreign: await keys.read('CALLER_KEY'),
      })
    )
  })

  const expected: Seen = { database: kysely, own: 'b', foreign: 'denied' }

  test("is built from the app's services, limited to what it declares itself", async () => {
    assert.deepEqual(await run(CALLER, 'ask'), expected)
  })

  test('has the same services as when the app calls it first', async () => {
    assert.deepEqual(await run(CALLED, 'answer'), expected)
    assert.deepEqual(await run(CALLER, 'ask'), expected)
  })

  test('is given the credentials the app named for it', async () => {
    Object.assign(app, {
      credentialService: { getAll: async () => ({ app_slack: 'app-token' }) },
    })
    wireAddon({
      name: 'keyed',
      package: CALLED,
      credentialOverrides: { slack: 'app_slack' },
    })
    define(CALLED, 'token', async (_s: unknown, _d: unknown, wire: any) =>
      wire.getCredential('slack')
    )
    define(CALLER, 'askToken', async (_s: unknown, _d: unknown, wire: any) =>
      wire.rpc.invoke('keyed:token', {})
    )
    const token: unknown = await run(CALLER, 'askToken')
    assert.equal(token, 'app-token')
  })

  test('reached over HTTP is sent the token the app keeps for it', async () => {
    const sent: string[] = []
    const original = globalThis.fetch
    globalThis.fetch = (async (_url: unknown, init: any) => {
      sent.push(init.headers.authorization)
      return new Response('{}', { status: 200 })
    }) as never
    try {
      Object.assign(app, {
        secrets: new LocalSecretService(
          new LocalVariablesService({ REMOTE_KEY: 'app-key' })
        ),
      })
      wireRemoteAddon({
        name: 'far',
        package: '@addon/far',
        serverUrl: 'https://far.example.com',
        auth: { secretId: 'REMOTE_KEY' },
      })
      define(CALLER, 'askFar', async (_s: unknown, _d: unknown, wire: any) =>
        wire.rpc.invoke('far:answer', {})
      )
      await run(CALLER, 'askFar')
      assert.deepEqual(sent, ['Bearer app-key'])
    } finally {
      globalThis.fetch = original
    }
  })

  test("is built from what the app's own code calls it with", async () => {
    // As under `pikku dev`, where the CLI's services are the published ones
    // until the app's factory has returned.
    pikkuState(null, 'package', 'singletonServices', {
      logger,
      config: {},
    } as never)
    assert.deepEqual(await run(CALLED, 'answer'), expected)
  })
})
