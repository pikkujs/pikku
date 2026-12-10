import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import type { Server } from 'node:http'
import express from 'express'
import { addFunction } from '@pikku/core/function'
import { httpRouter, wireHTTP } from '@pikku/core/http'
import {
  pikkuState,
  resetPikkuState,
  setSingletonServices,
} from '@pikku/core/state'
import type { Logger } from '@pikku/core/services'
import { pikkuExpressMiddleware } from '../src/pikku-express-middleware.js'

const logger = {
  info: () => {},
  error: () => {},
  warn: () => {},
  debug: () => {},
  trace: () => {},
  setLevel: () => {},
} as unknown as Logger

const wire = (route: string, id: string, func: () => Promise<unknown>) => {
  pikkuState(null, 'function', 'meta')[id] = {
    pikkuFuncId: id,
    inputSchemaName: null,
    outputSchemaName: null,
    sessionless: true,
  } as any
  pikkuState(null, 'http', 'meta').get[route] = {
    pikkuFuncId: id,
    route,
    method: 'get',
  } as any
  addFunction(id, { func, auth: false } as any)
  wireHTTP({
    method: 'get',
    route,
    func: { func, auth: false },
    auth: false,
  } as any)
}

const listen = (app: express.Express) =>
  new Promise<{ server: Server; origin: string }>((resolve) => {
    const server = app.listen(0, () => {
      const { port } = server.address() as { port: number }
      resolve({ server, origin: `http://127.0.0.1:${port}` })
    })
  })

describe('pikkuExpressMiddleware passes on what it does not handle', () => {
  const servers: Server[] = []
  const afterHits: string[] = []
  const unhandled: unknown[] = []
  let passThrough: string
  let answerAlways: string

  before(async () => {
    resetPikkuState()
    httpRouter.reset()
    setSingletonServices({
      logger,
      schema: {
        compileSchema: () => {},
        getSchemaNames: () => new Set<string>(),
      },
    } as any)
    wire('/hello', 'hello', async () => ({ from: 'pikku' }))
    httpRouter.initialize()

    const mount = async (respondWith404: boolean) => {
      const app = express()
      app.use(pikkuExpressMiddleware({ logger, respondWith404 }))
      app.get('/after', (_req, res) => {
        afterHits.push('after')
        res.json({ from: 'express' })
      })
      app.get('/hello', (_req, res) => {
        afterHits.push('hello-after-pikku')
        try {
          res.send('late')
        } catch (e) {
          unhandled.push(e)
        }
      })
      const { server, origin } = await listen(app)
      servers.push(server)
      return origin
    }
    passThrough = await mount(false)
    answerAlways = await mount(true)
  })

  after(() => {
    for (const server of servers) server.close()
  })

  test('a route Pikku handles is answered by Pikku and goes no further', async () => {
    afterHits.length = 0
    const res = await fetch(`${passThrough}/hello`)
    assert.equal(res.status, 200)
    assert.deepEqual(await res.json(), { from: 'pikku' })
    assert.deepEqual(afterHits, [])
  })

  test('a route Pikku does not know reaches the next handler', async () => {
    afterHits.length = 0
    const res = await fetch(`${passThrough}/after`)
    assert.equal(res.status, 200)
    assert.deepEqual(await res.json(), { from: 'express' })
    assert.deepEqual(afterHits, ['after'])
  })

  test('a path nothing handles is Express’s 404, not an empty 200', async () => {
    const res = await fetch(`${passThrough}/nothing-here`)
    assert.equal(res.status, 404)
  })

  test('with respondWith404 on, Pikku answers an unknown route itself', async () => {
    afterHits.length = 0
    const res = await fetch(`${answerAlways}/after`)
    assert.equal(res.status, 404)
    assert.deepEqual(afterHits, [])
  })
})
