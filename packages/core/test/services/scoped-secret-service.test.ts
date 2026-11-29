import { describe, test } from 'node:test'
import assert from 'node:assert'
import { ScopedSecretService } from '../../src/services/scoped-secret-service.js'

const createMockSecrets = () => ({
  getSecret: async <T>(key: string) => ({ key }) as T,
  hasSecret: async () => true,
  setSecret: async () => {},
  deleteSecret: async () => {},
  getSecrets: async <T>(keys: string[]) =>
    Object.fromEntries(keys.map((key) => [key, { key }])) as T,
})

describe('ScopedSecretService', () => {
  test('should allow access to allowed keys', async () => {
    const mock = createMockSecrets()
    const scoped = new ScopedSecretService(mock, new Set(['KEY1', 'KEY2']))
    const result = await scoped.getSecret('KEY1')
    assert.deepStrictEqual(result, { key: 'KEY1' })
  })

  test('should deny access to non-allowed keys', async () => {
    const mock = createMockSecrets()
    const scoped = new ScopedSecretService(mock, new Set(['KEY1']))
    await assert.rejects(() => scoped.getSecret('KEY2'), {
      message: 'Access denied to secret key: KEY2',
    })
  })

  test('should allow getSecret for allowed keys', async () => {
    const mock = createMockSecrets()
    const scoped = new ScopedSecretService(mock, new Set(['KEY1']))
    const result = await scoped.getSecret('KEY1')
    assert.deepStrictEqual(result, { key: 'KEY1' })
  })

  test('should deny getSecret for non-allowed keys', async () => {
    const mock = createMockSecrets()
    const scoped = new ScopedSecretService(mock, new Set(['KEY1']))
    await assert.rejects(() => scoped.getSecret('FORBIDDEN'), {
      message: 'Access denied to secret key: FORBIDDEN',
    })
  })

  test('should allow hasSecret for allowed keys', async () => {
    const mock = createMockSecrets()
    const scoped = new ScopedSecretService(mock, new Set(['KEY1']))
    const result = await scoped.hasSecret('KEY1')
    assert.strictEqual(result, true)
  })

  test('should deny hasSecret for non-allowed keys', async () => {
    const mock = createMockSecrets()
    const scoped = new ScopedSecretService(mock, new Set(['KEY1']))
    await assert.rejects(() => scoped.hasSecret('KEY2'), {
      message: 'Access denied to secret key: KEY2',
    })
  })

  test('should return batch secrets for allowed keys', async () => {
    const mock = createMockSecrets()
    const scoped = new ScopedSecretService(mock, new Set(['KEY1', 'KEY2']))
    const result = await scoped.getSecrets(['KEY1', 'KEY2'])
    assert.deepStrictEqual(result, {
      KEY1: { key: 'KEY1' },
      KEY2: { key: 'KEY2' },
    })
  })

  test('should reject batch getSecrets when any key is not allowed', async () => {
    const mock = createMockSecrets()
    const scoped = new ScopedSecretService(mock, new Set(['KEY1']))
    await assert.rejects(() => scoped.getSecrets(['KEY1', 'KEY2']), {
      message: 'Access denied to secret key: KEY2',
    })
  })

  test('should always throw on setSecret', async () => {
    const mock = createMockSecrets()
    const scoped = new ScopedSecretService(mock, new Set(['KEY1']))
    await assert.rejects(() => scoped.setSecret('KEY1', 'val'), {
      message: 'setSecret is not allowed in scoped secret service',
    })
  })

  test('should always throw on deleteSecret', async () => {
    const mock = createMockSecrets()
    const scoped = new ScopedSecretService(mock, new Set(['KEY1']))
    await assert.rejects(() => scoped.deleteSecret('KEY1'), {
      message: 'deleteSecret is not allowed in scoped secret service',
    })
  })
})
