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
  namespace: string,
  variables: VariablesService = createVariables()
): Promise<VariablesService> => {
  const services = (await getOrCreatePackageSingletonServices(
    ADDON_PACKAGE,
    { config: {}, variables } as CoreSingletonServices,
    addonInstanceForNamespace(namespace, ADDON_PACKAGE)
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

  test('each instance lists its own logical variables, including override-only names', async () => {
    const host = createVariables()
    await host.set('NORTH_URL', 'north')
    await host.set('SOUTH_URL', 'south')
    for (const name of ['north', 'south']) {
      const key = name.toUpperCase() + '_URL'
      wireAddon({
        name,
        package: ADDON_PACKAGE,
        variableOverrides: { ADDON_URL: key, DISPLAY_URL: key },
      })
      const variables = await variablesHandedToAddon(name, host)
      const expected = { ADDON_URL: name, DISPLAY_URL: name }
      assert.equal(await variables.get('ADDON_URL'), name)
      assert.deepEqual(
        await variables.getVariables(['ADDON_URL', 'DISPLAY_URL']),
        expected
      )
      assert.deepEqual(await variables.getAll(), expected)
      await assert.rejects(async () => variables.get(key), /Access denied/)
    }
    assert.equal(await host.get('ADDON_URL'), 'https://addon')
  })

  test('a missing override target cannot fall back to a host value with the logical name', async () => {
    wireAddon({
      name: 'example',
      package: ADDON_PACKAGE,
      variableOverrides: { ADDON_URL: 'MISSING' },
    })
    const variables = await variablesHandedToAddon('example')
    assert.equal(await variables.has('ADDON_URL'), false)
    assert.equal(await variables.get('ADDON_URL'), undefined)
    assert.deepEqual(await variables.getAll(), {})
  })

  test('remaps the original asynchronous snapshot once and preserves explicit undefined entries', async () => {
    const snapshot = Object.freeze({
      FIRST: 'a',
      SECOND: 'b',
      EMPTY: undefined,
      UNRELATED: 'keep',
    })
    const host = { ...createVariables(), getAll: async () => snapshot }
    wireAddon({
      name: 'example',
      package: ADDON_PACKAGE,
      variableOverrides: { FIRST: 'SECOND', SECOND: 'FIRST', THIRD: 'EMPTY' },
    })
    const variables = await variablesHandedToAddon('example', host)
    assert.deepEqual(await variables.getAll(), {
      FIRST: 'b',
      SECOND: 'a',
      THIRD: undefined,
    })
    assert.equal(snapshot.FIRST, 'a')
  })

  test('unscoped synchronous listings keep other host names and use aliases for the overridden names', async () => {
    wireAddon({
      name: 'example',
      package: ADDON_PACKAGE,
      globalVariables: 'manage host settings',
      variableOverrides: { ADDON_URL: 'REGIONAL_URL' },
    })
    const host = createVariables()
    await host.set('REGIONAL_URL', 'regional')
    const variables = await variablesHandedToAddon('example', host)
    assert.deepEqual(variables.getAll(), {
      ...(await host.getAll()),
      ADDON_URL: 'regional',
    })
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
