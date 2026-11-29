import { beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { pikkuState, resetPikkuState } from '../../../src/pikku-state.js'
import { getOrCreatePackageSingletonServices } from '../../../src/wirings/addon/addon-runner.js'
import { wireAddon } from '../../../src/wirings/addon/wire-addon.js'
import type { SecretService } from '../../../src/services/secret-service.js'
import type { CredentialService } from '../../../src/services/credential-service.js'
import type { CoreSingletonServices } from '../../../src/types/core.types.js'

const ADDON_PACKAGE = '@addon/example'

const createSecretService = (): SecretService =>
  ({
    getSecret: async (key: string) => `value-of-${key}` as never,
    hasSecret: async () => true,
    setSecret: async () => {},
    deleteSecret: async () => {},
    getSecrets: async (keys: string[]) =>
      Object.fromEntries(keys.map((k) => [k, `value-of-${k}`])) as never,
  }) as SecretService

const createCredentialService = (): CredentialService =>
  ({
    get: async (name: string) => `credential-of-${name}`,
    set: async () => {},
    delete: async () => {},
    has: async () => true,
    getAll: async () => ({ slack: 'a', stripe: 'b' }),
    getUsersWithCredential: async () => ['user-1'],
    getAllUsers: async () => ['user-1'],
  }) as unknown as CredentialService

const createParentServices = () =>
  ({
    config: {},
    logger: {
      debug: () => {},
      info: () => {},
      warn: () => {},
      error: () => {},
    },
    secrets: createSecretService(),
    credentialService: createCredentialService(),
  }) as unknown as CoreSingletonServices

/**
 * Registers an addon package whose singleton factory hands back whatever
 * secrets service the host decided it should see.
 */
const registerAddon = (
  declaredSecrets: string[] | null,
  declaredCredentials?: string[]
) => {
  pikkuState(ADDON_PACKAGE, 'package', 'factories', {
    createSingletonServices: (async (_config: unknown, parent: any) => ({
      ...parent,
      secretsSeenByAddon: parent.secrets,
      credentialsSeenByAddon: parent.credentialService,
    })) as never,
  })
  if (declaredSecrets) {
    pikkuState(ADDON_PACKAGE, 'package', 'declaredSecrets', declaredSecrets)
  }
  if (declaredCredentials) {
    pikkuState(
      ADDON_PACKAGE,
      'package',
      'credentialsMeta',
      Object.fromEntries(
        declaredCredentials.map((name) => [
          name,
          { name, displayName: name, type: 'singleton' },
        ])
      )
    )
  }
}

const servicesHandedToAddon = async (namespace: string) =>
  (await getOrCreatePackageSingletonServices(
    ADDON_PACKAGE,
    createParentServices(),
    pikkuState(null, 'addons', 'packages').get(namespace) as never
  )) as any

const secretsHandedToAddon = async (namespace: string) =>
  (await servicesHandedToAddon(namespace)).secretsSeenByAddon as SecretService

const credentialsHandedToAddon = async (namespace: string) =>
  (await servicesHandedToAddon(namespace))
    .credentialsSeenByAddon as CredentialService

describe('addon secrets are scoped to what the addon declared', () => {
  beforeEach(() => {
    resetPikkuState()
  })

  test('a declared secret is readable', async () => {
    registerAddon(['ADDON_KEY'])
    wireAddon({
      name: 'example',
      package: ADDON_PACKAGE,
    })

    const secrets = await secretsHandedToAddon('example')
    assert.equal(await secrets.getSecret('ADDON_KEY'), 'value-of-ADDON_KEY')
  })

  test('an undeclared secret is denied', async () => {
    registerAddon(['ADDON_KEY'])
    wireAddon({
      name: 'example',
      package: ADDON_PACKAGE,
    })

    const secrets = await secretsHandedToAddon('example')
    await assert.rejects(
      () => secrets.getSecret('SOMEONE_ELSES_KEY'),
      /denied/i
    )
  })

  test('a scoped addon cannot write secrets', async () => {
    registerAddon(['ADDON_KEY'])
    wireAddon({
      name: 'example',
      package: ADDON_PACKAGE,
    })

    const secrets = await secretsHandedToAddon('example')
    await assert.rejects(() => secrets.setSecret('ADDON_KEY', 'x'))
  })

  test('an addon that declares nothing is scoped to nothing', async () => {
    registerAddon([])
    wireAddon({
      name: 'example',
      package: ADDON_PACKAGE,
    })

    const secrets = await secretsHandedToAddon('example')
    await assert.rejects(() => secrets.getSecret('ADDON_KEY'), /denied/i)
  })

  test('globalSecrets, set by the host, hands over the whole service', async () => {
    registerAddon(['ADDON_KEY'])
    wireAddon({
      name: 'example',
      package: ADDON_PACKAGE,
      globalSecrets: 'administers secrets named by the operator at runtime',
    })

    const secrets = await secretsHandedToAddon('example')
    assert.equal(
      await secrets.getSecret('SOMEONE_ELSES_KEY'),
      'value-of-SOMEONE_ELSES_KEY'
    )
    await assert.doesNotReject(() => secrets.setSecret('ADDON_KEY', 'x'))
  })

  // The shape @pikku/addon-admin is wired with: it declares no secrets itself,
  // so secretHas / secretGet reach a name only through the exemption.
  test('an addon declaring nothing reads and checks any name once globalSecrets is set', async () => {
    registerAddon([])
    wireAddon({
      name: 'admin',
      package: ADDON_PACKAGE,
      expose: true,
      globalSecrets: 'administers secrets named by the operator at runtime',
    })

    const secrets = await secretsHandedToAddon('admin')
    assert.equal(await secrets.hasSecret('UNDECLARED_KEY'), true)
    assert.equal(
      await secrets.getSecret('UNDECLARED_KEY'),
      'value-of-UNDECLARED_KEY'
    )
  })

  test('the same addon without globalSecrets is refused on has and get', async () => {
    registerAddon([])
    wireAddon({ name: 'admin', package: ADDON_PACKAGE, expose: true })

    const secrets = await secretsHandedToAddon('admin')
    await assert.rejects(
      () => secrets.hasSecret('UNDECLARED_KEY'),
      /Access denied to secret key: UNDECLARED_KEY/
    )
    await assert.rejects(
      () => secrets.getSecret('UNDECLARED_KEY'),
      /Access denied to secret key: UNDECLARED_KEY/
    )
  })

  test('an addon with no singleton factory is still scoped', async () => {
    pikkuState(ADDON_PACKAGE, 'package', 'declaredSecrets', ['ADDON_KEY'])
    wireAddon({
      name: 'example',
      package: ADDON_PACKAGE,
    })

    const services = await getOrCreatePackageSingletonServices(
      ADDON_PACKAGE,
      createParentServices(),
      pikkuState(null, 'addons', 'packages').get('example') as never
    )

    assert.equal(
      await services.secrets.getSecret('ADDON_KEY'),
      'value-of-ADDON_KEY'
    )
    await assert.rejects(
      () => services.secrets.getSecret('SOMEONE_ELSES_KEY'),
      /denied/i
    )
  })

  test('scoping applies to the key the addon asks for, not the aliased one', async () => {
    registerAddon(['ADDON_KEY'])
    wireAddon({
      name: 'example',
      package: ADDON_PACKAGE,
      secretOverrides: { ADDON_KEY: 'PROD_ADDON_KEY' },
    })

    const secrets = await secretsHandedToAddon('example')
    assert.equal(
      await secrets.getSecret('ADDON_KEY'),
      'value-of-PROD_ADDON_KEY'
    )
    await assert.rejects(() => secrets.getSecret('PROD_ADDON_KEY'), /denied/i)
  })
})

describe('addon credentials are scoped to what the addon declared', () => {
  beforeEach(() => {
    resetPikkuState()
  })

  test('a declared credential is reachable', async () => {
    registerAddon(['ADDON_KEY'], ['slack'])
    wireAddon({ name: 'example', package: ADDON_PACKAGE })

    const credentials = await credentialsHandedToAddon('example')
    assert.equal(await credentials.get('slack'), 'credential-of-slack')
  })

  test('an undeclared credential is denied', async () => {
    registerAddon(['ADDON_KEY'], ['slack'])
    wireAddon({ name: 'example', package: ADDON_PACKAGE })

    const credentials = await credentialsHandedToAddon('example')
    await assert.rejects(() => credentials.get('stripe'), /denied/i)
  })

  test('a scoped addon cannot enumerate the app users', async () => {
    registerAddon(['ADDON_KEY'], ['slack'])
    wireAddon({ name: 'example', package: ADDON_PACKAGE })

    const credentials = await credentialsHandedToAddon('example')
    await assert.rejects(() => credentials.getAllUsers(), /denied/i)
  })

  test('an addon with no singleton factory is still scoped', async () => {
    pikkuState(ADDON_PACKAGE, 'package', 'credentialsMeta', {
      slack: { name: 'slack', displayName: 'slack', type: 'singleton' },
    } as never)
    wireAddon({ name: 'example', package: ADDON_PACKAGE })

    const services = await getOrCreatePackageSingletonServices(
      ADDON_PACKAGE,
      createParentServices(),
      pikkuState(null, 'addons', 'packages').get('example') as never
    )
    const credentials = services.credentialService as CredentialService

    assert.equal(await credentials.get('slack'), 'credential-of-slack')
    await assert.rejects(() => credentials.get('stripe'), /denied/i)
    await assert.rejects(() => credentials.getAllUsers(), /denied/i)
  })

  test('globalCredentials, set by the host, hands over the whole service', async () => {
    registerAddon(['ADDON_KEY'], ['slack'])
    wireAddon({
      name: 'example',
      package: ADDON_PACKAGE,
      globalCredentials: 'links credentials an operator names at runtime',
    })

    const credentials = await credentialsHandedToAddon('example')
    assert.equal(await credentials.get('stripe'), 'credential-of-stripe')
    assert.deepEqual(await credentials.getAllUsers(), ['user-1'])
  })
})

/**
 * An addon whose secret names come off its input rather than its own source
 * declares nothing, so the host lends it names it could not have derived.
 *
 * knowledge: decisions/security/decision-secretless-functions.md
 */
describe('the host grants an addon secrets it could not declare', () => {
  beforeEach(() => {
    resetPikkuState()
  })

  test('a granted secret is readable', async () => {
    registerAddon([])
    wireAddon({
      name: 'example',
      package: ADDON_PACKAGE,
      secretGrants: ['STRIPE_KEY'],
    })

    const secrets = await secretsHandedToAddon('example')
    assert.equal(await secrets.getSecret('STRIPE_KEY'), 'value-of-STRIPE_KEY')
  })

  test('a secret the host did not grant is still denied', async () => {
    registerAddon([])
    wireAddon({
      name: 'example',
      package: ADDON_PACKAGE,
      secretGrants: ['STRIPE_KEY'],
    })

    const secrets = await secretsHandedToAddon('example')
    await assert.rejects(() => secrets.getSecret('DATABASE_URL'), /denied/i)
  })

  test('a grant adds to what the addon declared rather than replacing it', async () => {
    registerAddon(['ADDON_KEY'])
    wireAddon({
      name: 'example',
      package: ADDON_PACKAGE,
      secretGrants: ['STRIPE_KEY'],
    })

    const secrets = await secretsHandedToAddon('example')
    assert.equal(await secrets.getSecret('ADDON_KEY'), 'value-of-ADDON_KEY')
    assert.equal(await secrets.getSecret('STRIPE_KEY'), 'value-of-STRIPE_KEY')
  })

  test('an overridden secret is granted by the override itself', async () => {
    registerAddon([])
    wireAddon({
      name: 'example',
      package: ADDON_PACKAGE,
      secretOverrides: { MAILGUN_KEY: 'PROD_EMAIL_KEY' },
    })

    const secrets = await secretsHandedToAddon('example')
    assert.equal(
      await secrets.getSecret('MAILGUN_KEY'),
      'value-of-PROD_EMAIL_KEY'
    )
  })

  test('a grant is checked before the override renames it', async () => {
    registerAddon([])
    wireAddon({
      name: 'example',
      package: ADDON_PACKAGE,
      secretGrants: ['MAILGUN_KEY'],
      secretOverrides: { MAILGUN_KEY: 'PROD_EMAIL_KEY' },
    })

    const secrets = await secretsHandedToAddon('example')
    assert.equal(
      await secrets.getSecret('MAILGUN_KEY'),
      'value-of-PROD_EMAIL_KEY'
    )
    await assert.rejects(() => secrets.getSecret('PROD_EMAIL_KEY'), /denied/i)
  })

  test('a granted credential is readable', async () => {
    registerAddon([], [])
    wireAddon({
      name: 'example',
      package: ADDON_PACKAGE,
      credentialGrants: ['stripe'],
    })

    const credentials = await credentialsHandedToAddon('example')
    assert.equal(await credentials.get('stripe'), 'credential-of-stripe')
    await assert.rejects(() => credentials.get('slack'), /denied/i)
  })

  test('a granted credential does not widen the rest of the service', async () => {
    registerAddon([], [])
    wireAddon({
      name: 'example',
      package: ADDON_PACKAGE,
      credentialGrants: ['stripe'],
    })

    const credentials = await credentialsHandedToAddon('example')
    await assert.rejects(() => credentials.getAllUsers(), /denied/i)
  })

  test('an addon without a singleton factory is granted too', async () => {
    pikkuState(ADDON_PACKAGE, 'package', 'declaredSecrets', [])
    wireAddon({
      name: 'example',
      package: ADDON_PACKAGE,
      secretGrants: ['STRIPE_KEY'],
    })

    const services = await getOrCreatePackageSingletonServices(
      ADDON_PACKAGE,
      createParentServices(),
      pikkuState(null, 'addons', 'packages').get('example') as never
    )

    assert.equal(
      await services.secrets.getSecret('STRIPE_KEY'),
      'value-of-STRIPE_KEY'
    )
    await assert.rejects(
      () => services.secrets.getSecret('DATABASE_URL'),
      /denied/i
    )
  })
})
