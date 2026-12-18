import { beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { pikkuState, resetPikkuState } from '../../../src/pikku-state.js'
import {
  addonInstanceForNamespace,
  getOrCreatePackageSingletonServices,
} from '../../../src/wirings/addon/addon-runner.js'
import { wireAddon } from '../../../src/wirings/addon/wire-addon.js'
import type { VariablesService } from '../../../src/services/variables-service.js'
import type { CoreSingletonServices } from '../../../src/types/core.types.js'

const ADDON_PACKAGE = '@addon/example'

const createVariables = (): VariablesService => {
  const env: Record<string, string> = {
    ADDON_URL: 'https://addon',
    HOST_SECRET: 'hunter2',
  }
  return {
    get: (name: string) => env[name] as never,
    getVariables: (names: string[]) =>
      Object.fromEntries(names.map((n) => [n, env[n]])) as never,
    getAll: () => ({ ...env }),
    set: (name: string, value: unknown) => {
      env[name] = String(value)
    },
    has: (name: string) => name in env,
    delete: (name: string) => {
      delete env[name]
    },
  }
}

const variablesHandedToAddon = async (
  namespace: string
): Promise<VariablesService> => {
  const services = (await getOrCreatePackageSingletonServices(
    ADDON_PACKAGE,
    { config: {}, variables: createVariables() } as CoreSingletonServices,
    pikkuState(null, 'addons', 'packages').get(namespace) as never
  )) as any
  return services.variablesSeenByAddon
}

describe('addon variables are scoped to what the addon declared', () => {
  beforeEach(() => {
    resetPikkuState()
    pikkuState(ADDON_PACKAGE, 'package', 'factories', {
      createSingletonServices: (async (_config: unknown, parent: any) => ({
        ...parent,
        variablesSeenByAddon: parent.variables,
      })) as never,
    })
    pikkuState(ADDON_PACKAGE, 'package', 'declaredVariables', ['ADDON_URL'])
  })

  test('a declared variable is readable and nothing else is', async () => {
    wireAddon({ name: 'example', package: ADDON_PACKAGE })
    const variables = await variablesHandedToAddon('example')

    assert.equal(await variables.get('ADDON_URL'), 'https://addon')
    assert.throws(() => variables.get('HOST_SECRET'), /Access denied/)
    assert.throws(() => variables.has('HOST_SECRET'), /Access denied/)
    assert.throws(
      () => variables.getVariables(['ADDON_URL', 'HOST_SECRET']),
      /Access denied/
    )
    assert.deepEqual(await variables.getAll(), { ADDON_URL: 'https://addon' })
  })

  test('writes are refused', async () => {
    wireAddon({ name: 'example', package: ADDON_PACKAGE })
    const variables = await variablesHandedToAddon('example')

    assert.throws(() => variables.set('ADDON_URL', 'x'), /not allowed/)
    assert.throws(() => variables.delete('ADDON_URL'), /not allowed/)
  })

  test('a grant lends one more variable', async () => {
    wireAddon({
      name: 'example',
      package: ADDON_PACKAGE,
      variableGrants: ['HOST_SECRET'],
    })
    const variables = await variablesHandedToAddon('example')

    assert.equal(await variables.get('HOST_SECRET'), 'hunter2')
  })

  test('globalVariables hands over the whole service', async () => {
    wireAddon({
      name: 'example',
      package: ADDON_PACKAGE,
      globalVariables: 'needs everything',
    })
    const variables = await variablesHandedToAddon('example')

    assert.equal(await variables.get('HOST_SECRET'), 'hunter2')
  })

  test('globalVariables lets the addon write, which a scoped service never does', async () => {
    wireAddon({
      name: 'example',
      package: ADDON_PACKAGE,
      globalVariables: 'administers variables',
    })
    const variables = await variablesHandedToAddon('example')

    await variables.set('SIGN_IN_POLICY', '{"x":1}')
    assert.equal(await variables.has('SIGN_IN_POLICY'), true)
  })

  test('a grant and globalVariables hold when the instance is resolved by its namespace, as an RPC or route resolves it', async () => {
    wireAddon({
      name: 'example',
      package: ADDON_PACKAGE,
      variableGrants: ['HOST_SECRET'],
    })
    const granted = (await getOrCreatePackageSingletonServices(
      ADDON_PACKAGE,
      { config: {}, variables: createVariables() } as CoreSingletonServices,
      addonInstanceForNamespace('example', ADDON_PACKAGE)
    )) as any
    assert.equal(
      await granted.variablesSeenByAddon.get('HOST_SECRET'),
      'hunter2'
    )

    resetPikkuState()
    pikkuState(ADDON_PACKAGE, 'package', 'factories', {
      createSingletonServices: (async (_config: unknown, parent: any) => ({
        ...parent,
        variablesSeenByAddon: parent.variables,
      })) as never,
    })
    wireAddon({
      name: 'example',
      package: ADDON_PACKAGE,
      globalVariables: 'needs everything',
    })
    const all = (await getOrCreatePackageSingletonServices(
      ADDON_PACKAGE,
      { config: {}, variables: createVariables() } as CoreSingletonServices,
      addonInstanceForNamespace('example', ADDON_PACKAGE)
    )) as any
    assert.equal(await all.variablesSeenByAddon.get('HOST_SECRET'), 'hunter2')
  })
})

describe('project-wide addonVariableGrants', () => {
  beforeEach(() => {
    resetPikkuState()
    pikkuState(ADDON_PACKAGE, 'package', 'factories', {
      createSingletonServices: (async (_config: unknown, parent: any) => ({
        ...parent,
        variablesSeenByAddon: parent.variables,
      })) as never,
    })
    pikkuState(ADDON_PACKAGE, 'package', 'declaredVariables', ['ADDON_URL'])
    pikkuState(null, 'package', 'addonVariableGrants', ['PLATFORM_STAGE_ID'])
  })

  const createPlatformVariables = (): VariablesService => {
    const variables = createVariables()
    void variables.set('PLATFORM_STAGE_ID', 'stage-1')
    return variables
  }

  const resolve = async (namespace: string) =>
    (
      (await getOrCreatePackageSingletonServices(
        ADDON_PACKAGE,
        {
          config: {},
          variables: createPlatformVariables(),
        } as CoreSingletonServices,
        addonInstanceForNamespace(namespace, ADDON_PACKAGE)
      )) as any
    ).variablesSeenByAddon as VariablesService

  test('a project grant is readable inside an addon wired without grants', async () => {
    wireAddon({ name: 'example', package: ADDON_PACKAGE })
    const variables = await resolve('example')

    assert.equal(await variables.get('PLATFORM_STAGE_ID'), 'stage-1')
    assert.equal(await variables.has('PLATFORM_STAGE_ID'), true)
    assert.deepEqual(await variables.getAll(), {
      ADDON_URL: 'https://addon',
      PLATFORM_STAGE_ID: 'stage-1',
    })
  })

  test('a variable neither declared nor granted is still refused', async () => {
    wireAddon({ name: 'example', package: ADDON_PACKAGE })
    const variables = await resolve('example')

    assert.throws(() => variables.get('HOST_SECRET'), /Access denied/)
  })

  test('writes to a project-granted variable are still refused', async () => {
    wireAddon({ name: 'example', package: ADDON_PACKAGE })
    const variables = await resolve('example')

    assert.throws(() => variables.set('PLATFORM_STAGE_ID', 'x'), /not allowed/)
  })

  test('a per-wireAddon grant still works beside the project grant', async () => {
    wireAddon({
      name: 'example',
      package: ADDON_PACKAGE,
      variableGrants: ['HOST_SECRET'],
    })
    const variables = await resolve('example')

    assert.equal(await variables.get('HOST_SECRET'), 'hunter2')
    assert.equal(await variables.get('PLATFORM_STAGE_ID'), 'stage-1')
  })

  test('every instance gets the project grant, including one resolved with no instance', async () => {
    wireAddon({ name: 'first', package: ADDON_PACKAGE })
    wireAddon({ name: 'second', package: ADDON_PACKAGE })

    assert.equal(
      await (await resolve('first')).get('PLATFORM_STAGE_ID'),
      'stage-1'
    )
    assert.equal(
      await (await resolve('second')).get('PLATFORM_STAGE_ID'),
      'stage-1'
    )

    resetPikkuState()
    pikkuState(ADDON_PACKAGE, 'package', 'declaredVariables', ['ADDON_URL'])
    pikkuState(null, 'package', 'addonVariableGrants', ['PLATFORM_STAGE_ID'])
    const bare = (await getOrCreatePackageSingletonServices(ADDON_PACKAGE, {
      config: {},
      variables: createPlatformVariables(),
    } as CoreSingletonServices)) as CoreSingletonServices
    assert.equal(await bare.variables!.get('PLATFORM_STAGE_ID'), 'stage-1')
    assert.throws(() => bare.variables!.get('HOST_SECRET'), /Access denied/)
  })

  test('without a project grant the platform variable is refused, as before', async () => {
    pikkuState(null, 'package', 'addonVariableGrants', null)
    wireAddon({ name: 'example', package: ADDON_PACKAGE })
    const variables = await resolve('example')

    assert.throws(() => variables.get('PLATFORM_STAGE_ID'), /Access denied/)
  })
})
