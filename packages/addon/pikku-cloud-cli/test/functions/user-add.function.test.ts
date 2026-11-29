import { after, beforeEach, describe, test } from 'node:test'
import assert from 'node:assert'
import { mock } from 'bun:test'
import * as configLib from '../../src/lib/config.js'
import * as httpLib from '../../src/lib/http.js'
import * as stageLib from '../../src/lib/stage.js'
import { CloudPreconditionError } from '@pikku/cli/addon-support'

/**
 * The command itself, against a faked cloud and a faked stage: what reaches
 * the stage's `admin:createUser` is the whole of what the user ends up with,
 * so the URL, the bearer and the body are asserted at that boundary.
 *
 * `mock.module` outlives this file (see changes-commands.test.ts), so each
 * fake falls back to the real export once `override` is switched off.
 */
const realConfig = { ...configLib }
const realHttp = { ...httpLib }
const realStage = { ...stageLib }
let override = true

let context: { token: string | null; projectId: string | null }
const invoked: { name: string; data: any }[] = []

await mock.module('../../src/lib/config.js', () => ({
  ...realConfig,
  resolveApiContext: async (opts?: any) =>
    override
      ? { apiUrl: 'https://cloud.test', ...context }
      : realConfig.resolveApiContext(opts),
}))

await mock.module('../../src/lib/http.js', () => ({
  ...realHttp,
  getCloudRPC: (opts: any) =>
    override
      ? {
          invoke: async (name: string, data: unknown) => {
            invoked.push({ name, data })
            return {
              token: 'op-token',
              appUrl: 'https://stage.test',
              expiresAt: 0,
            }
          },
        }
      : realHttp.getCloudRPC(opts),
}))

await mock.module('../../src/lib/stage.js', () => ({
  ...realStage,
  resolveStage: async (rpc: any, projectId: string, requested?: string) =>
    override
      ? { stageId: 'stage_1', branch: requested ?? 'main' }
      : realStage.resolveStage(rpc, projectId, requested),
}))

const realFetch = globalThis.fetch
let requests: { url: string; init: RequestInit }[] = []
let stageResponse: Response

after(() => {
  override = false
  globalThis.fetch = realFetch
})

const { CloudUserAdd } =
  await import('../../src/functions/user-add.function.js')

const run = (data: Record<string, unknown>) =>
  CloudUserAdd.func({} as any, data as any, {} as any)

describe('cloud user add', () => {
  beforeEach(() => {
    context = { token: 'user-token', projectId: 'proj_1' }
    invoked.length = 0
    requests = []
    stageResponse = new Response(JSON.stringify({ userId: 'usr_1' }))
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      requests.push({ url, init })
      return stageResponse
    }) as typeof fetch
  })

  test("calls the stage's own admin:createUser with an operator token", async () => {
    const result = await run({
      email: 'a@b.test',
      password: 'hunter2',
      name: 'Ada',
      branch: 'staging',
    })

    assert.deepStrictEqual(invoked, [
      { name: 'cloud:createStageOperatorToken', data: { stageId: 'stage_1' } },
    ])
    assert.strictEqual(requests.length, 1)
    const { url, init } = requests[0]!
    assert.strictEqual(url, 'https://stage.test/api/rpc/admin%3AcreateUser')
    assert.strictEqual(
      (init.headers as Record<string, string>).Authorization,
      'Bearer op-token'
    )
    assert.deepStrictEqual(JSON.parse(init.body as string), {
      rpcName: 'admin:createUser',
      data: { email: 'a@b.test', password: 'hunter2', name: 'Ada' },
    })
    assert.deepStrictEqual(result, {
      email: 'a@b.test',
      userId: 'usr_1',
      branch: 'staging',
    })
  })

  test('never echoes a password the operator chose', async () => {
    const result = await run({ email: 'a@b.test', password: 'hunter2' })
    assert.strictEqual('generatedPassword' in result, false)
  })

  test('refuses without a login, before touching the stage', async () => {
    context.token = null
    await assert.rejects(
      () => run({ email: 'a@b.test', password: 'x' }),
      (error: unknown) =>
        error instanceof CloudPreconditionError &&
        /pikku cloud login/.test(error.message)
    )
    assert.strictEqual(requests.length, 0)
  })

  test('refuses without a linked project', async () => {
    context.projectId = null
    await assert.rejects(
      () => run({ email: 'a@b.test', password: 'x' }),
      /pikku cloud link/
    )
  })

  test('names the missing addon when the stage has no admin:createUser', async () => {
    stageResponse = new Response('not found', { status: 404 })
    await assert.rejects(
      () => run({ email: 'a@b.test', password: 'x' }),
      /has not wired @pikku\/addon-admin.*Nothing was created/
    )
  })

  test('passes the stage refusal through verbatim', async () => {
    stageResponse = new Response('User already exists', { status: 409 })
    await assert.rejects(
      () => run({ email: 'a@b.test', password: 'x' }),
      /User already exists/
    )
  })

  test('refuses a success that carries no userId', async () => {
    stageResponse = new Response('{}')
    await assert.rejects(
      () => run({ email: 'a@b.test', password: 'x' }),
      /returned no userId/
    )
  })
})
