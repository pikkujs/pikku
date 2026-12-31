import { beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  addFunction,
  runPikkuFunc,
} from '../../../src/function/function-runner.js'
import {
  addGlobalMiddleware,
  addTagMiddleware,
} from '../../../src/middleware-runner.js'
import type { CorePikkuMiddleware } from '../../../src/middleware/middleware.types.js'
import { pikkuState, resetPikkuState } from '../../../src/pikku-state.js'
import { LocalSecretService } from '../../../src/services/local-secrets.js'
import { LocalVariablesService } from '../../../src/services/local-variables.js'
import type { CoreSingletonServices } from '../../../src/types/core.types.js'
import { getOrCreatePackageSingletonServices } from '../../../src/wirings/addon/addon-runner.js'
import { wireAddon } from '../../../src/wirings/addon/wire-addon.js'

const ADDON = '@addon/scoped'
const logger = { info() {}, warn() {}, error() {}, debug() {} }

/** Which of the app's own values `services` can read. */
const readApp = async (services: CoreSingletonServices) => {
  const readable: string[] = []
  const attempt = async (name: string, read: () => unknown) => {
    try {
      if (await read()) readable.push(name)
    } catch {}
  }
  await attempt('variable', () => services.variables.get('PLATFORM_STAGE_ID'))
  await attempt('secret', () => services.secrets.getSecret('PLATFORM_SECRET'))
  return readable
}

const ALLOWED = ['variable', 'secret']
const DENIED: string[] = []

/** See `app-global-middleware-gets-the-app-services.md`. */
describe("middleware around an addon's function", () => {
  let app: CoreSingletonServices
  let seen: Record<string, unknown[]>

  const recorder =
    (name: string): CorePikkuMiddleware =>
    async (services, _wire, next) => {
      seen[name] = await readApp(services as CoreSingletonServices)
      await next()
    }

  const run = (singletonServices: CoreSingletonServices) =>
    runPikkuFunc('rpc', 'act', 'act', {
      singletonServices,
      data: () => ({}),
      wire: {},
      auth: false,
      packageName: ADDON,
    } as never)

  beforeEach(() => {
    resetPikkuState()
    seen = {}
    app = {
      config: {},
      logger,
      variables: new LocalVariablesService({ PLATFORM_STAGE_ID: 'stage-1' }),
      secrets: new LocalSecretService(
        new LocalVariablesService({ PLATFORM_SECRET: 'shh' })
      ),
    } as never
    pikkuState(null, 'package', 'singletonServices', app)
    wireAddon({ name: 'scoped', package: ADDON })
    pikkuState(ADDON, 'package', 'factories', {
      createSingletonServices: async (_config: unknown, parent: object) => ({
        ...parent,
      }),
    } as never)
    pikkuState(ADDON, 'function', 'meta')['act'] = {
      pikkuFuncId: 'act',
      inputSchemaName: null,
      outputSchemaName: null,
      sessionless: true,
      middleware: [{ type: 'tag', tag: 'own' }],
    } as never
    addFunction(
      'act',
      {
        auth: false,
        func: async (services: CoreSingletonServices) => {
          seen.function = await readApp(services)
        },
      } as never,
      ADDON
    )
  })

  test("the app's global reads what the app can; the function still cannot", async () => {
    addGlobalMiddleware([recorder('app')])
    await run(app)
    assert.deepEqual(seen, { app: ALLOWED, function: DENIED })
  })

  test("the addon's own global and tag middleware stay scoped", async () => {
    addGlobalMiddleware([recorder('app')])
    addGlobalMiddleware([recorder('addonGlobal')], ADDON)
    addTagMiddleware('own', [recorder('addonTag')], ADDON)
    await run(app)
    assert.deepEqual(seen, {
      app: ALLOWED,
      addonGlobal: DENIED,
      addonTag: DENIED,
      function: DENIED,
    })
  })

  test("a call made with an addon's services still gives the app's global the app's", async () => {
    addGlobalMiddleware([recorder('app')])
    await run(await getOrCreatePackageSingletonServices(ADDON, app))
    assert.deepEqual(seen, { app: ALLOWED, function: DENIED })
  })
})
