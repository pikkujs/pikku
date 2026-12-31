import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import { afterEach, describe, test } from 'node:test'
import { z } from 'zod'
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../../src/errors/index.js'
import {
  SEALED_CONTENT_ORIGIN,
  sealConnector,
  type SealedConnector,
} from '../../src/sealed/index.js'

const real = globalThis.fetch
afterEach(() => {
  globalThis.fetch = real
})

const host = (connector: Omit<SealedConnector, 'context'>) => {
  const module = sealConnector({
    context: new AsyncLocalStorage<object>(),
    ...connector,
  })
  const post = async (path: string, body: object) => {
    const response = await module.fetch(
      new Request(`http://sealed${path}`, {
        method: 'POST',
        body: JSON.stringify(body),
      })
    )
    return response.json() as Promise<any>
  }
  return {
    call: (
      action: string,
      input: object = {},
      extra: { id?: string; settings?: object; key?: string } = {}
    ) => post('/call', { id: 'one', action, input, settings: {}, ...extra }),
    answer: (answers: object[], id = 'one') =>
      post('/answers', { id, answers }),
  }
}
const text = (value: string) => Buffer.from(value).toString('base64')

describe('sealConnector', () => {
  test('hands out its requests, and goes on with their answers', async () => {
    const { call, answer } = host({
      actions: {
        add: {
          func: async (_services, { name }) => {
            const [a, b] = await Promise.all([
              fetch('https://a.example/x', { method: 'POST', body: name }),
              fetch('https://b.example/y', { headers: { 'x-a': '1' } }),
            ])
            const last = await fetch('https://a.example/z')
            return [await a.text(), b.status, last.status]
          },
        },
      },
    })
    const { wants } = await call('add', { name: 'Ada' })
    assert.deepEqual(
      wants.map((w: any) => [w.method, w.url]),
      [
        ['POST', 'https://a.example/x'],
        ['GET', 'https://b.example/y'],
      ]
    )
    assert.equal(Buffer.from(wants[0].body, 'base64').toString(), 'Ada')
    assert.deepEqual(wants[1].headers, [['x-a', '1']])
    const second = await answer([
      { id: wants[1].id, status: 204 },
      { id: wants[0].id, status: 200, body: text('made') },
    ])
    assert.equal(second.wants[0].url, 'https://a.example/z')
    assert.deepEqual(await answer([{ id: second.wants[0].id, status: 404 }]), {
      done: ['made', 204, 404],
    })
  })

  test('its files are requests only its host can answer', async () => {
    const { call, answer } = host({
      actions: {
        save: {
          func: async ({ content }) => {
            await content.writeFile({
              bucket: 'qr',
              key: 'a.txt',
              stream: new Blob(['hello']).stream(),
            })
            const back = await content.readFileAsBuffer({
              bucket: 'qr',
              key: 'a.txt',
            })
            return back.toString()
          },
        },
      },
    })
    const { wants } = await call('save')
    const url = new URL(wants[0].url)
    assert.equal(url.origin, SEALED_CONTENT_ORIGIN)
    assert.deepEqual([wants[0].method, url.pathname], ['POST', '/writeFile'])
    assert.deepEqual(JSON.parse(url.searchParams.get('args')!), {
      bucket: 'qr',
      key: 'a.txt',
    })
    assert.equal(Buffer.from(wants[0].body, 'base64').toString(), 'hello')
    const read = await answer([
      { id: wants[0].id, status: 200, body: text('true') },
    ])
    assert.equal(read.wants[0].method, 'GET')
    assert.deepEqual(
      await answer([
        { id: read.wants[0].id, status: 200, body: text('hello') },
      ]),
      { done: 'hello' }
    )
  })

  test('a refused file fails the call', async () => {
    const { call, answer } = host({
      actions: {
        drop: {
          func: ({ content }) => content.deleteFile({ bucket: '', key: 'a' }),
        },
      },
    })
    const { wants } = await call('drop')
    assert.deepEqual(await answer([{ id: wants[0].id, status: 403 }]), {
      failed: 'other',
    })
  })

  test('a request nobody could make fails as fetch does', async () => {
    const { call, answer } = host({
      actions: {
        get: {
          func: () => fetch('https://a.example/').catch((e) => e.name),
        },
      },
    })
    const { wants } = await call('get')
    assert.deepEqual(await answer([{ id: wants[0].id }]), { done: 'TypeError' })
  })

  test('calls side by side keep their own requests', async () => {
    const { call, answer } = host({
      actions: {
        get: {
          func: async (_services, { n }) =>
            (await fetch(`https://a.example/${n}`)).status + n,
        },
      },
    })
    const [a, b] = await Promise.all([
      call('get', { n: 1 }, { id: 'a' }),
      call('get', { n: 2 }, { id: 'b' }),
    ])
    assert.equal(b.wants[0].url, 'https://a.example/2')
    assert.deepEqual(await answer([{ id: b.wants[0].id, status: 200 }], 'b'), {
      done: 202,
    })
    assert.deepEqual(await answer([{ id: a.wants[0].id, status: 200 }], 'a'), {
      done: 201,
    })
  })

  test('its services get the key and settings as they do in an app', async () => {
    const func = ({ api }: any) => api
    const singleton = host({
      actions: { show: { func } },
      key: { name: 'API_KEY' },
      defaults: { BASE: 'https://a.example', REGION: 'eu' },
      createSingletonServices: async (
        _config,
        { secrets, variables }: any
      ) => ({
        api: [
          (await secrets.getSecret('API_KEY')).reveal(),
          variables.get('BASE'),
          variables.get('REGION'),
        ],
      }),
    })
    assert.deepEqual(
      await singleton.call(
        'show',
        {},
        { key: 'k', settings: { REGION: 'us' } }
      ),
      { done: ['k', 'https://a.example', 'us'] }
    )
    const wire = host({
      actions: { show: { func } },
      key: { name: 'api', field: 'apiKey' },
      createWireServices: async (_services, { getCredential }: any) => ({
        api: [await getCredential('api'), await getCredential('other')],
      }),
    })
    assert.deepEqual(await wire.call('show', {}, { key: 'k' }), {
      done: [{ apiKey: 'k' }, null],
    })
  })

  test('says when the input is wrong, and nothing else about a failure', async () => {
    const { call } = host({
      actions: {
        get: {
          input: z.object({ n: z.number().default(3) }),
          func: async (_services, { n }) => {
            if (n < 0) throw new Error('its own words')
            return n
          },
        },
      },
    })
    assert.deepEqual(await call('get'), { done: 3 })
    assert.deepEqual(await call('get', { n: 'x' }), { failed: 'input' })
    assert.deepEqual(await call('toString'), { failed: 'input' })
    assert.deepEqual(await call('get', { n: -1 }), { failed: 'other' })
  })

  test('an addon that says no is not one that broke', async () => {
    class Gone extends NotFoundError {}
    const refuse = (error: Error) => ({
      func: async () => {
        throw error
      },
    })
    const { call } = host({
      actions: {
        bad: refuse(new BadRequestError('its own words')),
        gone: refuse(new Gone('its own words')),
        clash: refuse(new ConflictError('its own words')),
        forbidden: refuse(new ForbiddenError('its own words')),
        broken: refuse(new TypeError('its own words')),
      },
    })
    for (const action of ['bad', 'gone', 'clash'])
      assert.deepEqual(await call(action), { failed: 'input' }, action)
    for (const action of ['forbidden', 'broken'])
      assert.deepEqual(await call(action), { failed: 'other' }, action)
  })
})
