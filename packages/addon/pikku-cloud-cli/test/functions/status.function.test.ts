import { after, beforeEach, describe, test } from 'node:test'
import assert from 'node:assert'
import { mock } from 'bun:test'
import * as configLib from '../../src/lib/config.js'
import * as httpLib from '../../src/lib/http.js'

const realConfig = { ...configLib }
const realHttp = { ...httpLib }
let override = true

let context: { token: string | null; projectId: string | null }
let responses: Record<string, unknown>
const invoked: string[] = []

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
          invoke: async (name: string) => {
            invoked.push(name)
            return responses[name]
          },
        }
      : realHttp.getCloudRPC(opts),
}))

after(() => {
  override = false
})

const { CloudStatus, renderStatus } =
  await import('../../src/functions/status.function.js')

const run = (data: Record<string, unknown>) =>
  CloudStatus.func({} as any, data as any, {} as any)

const printed = (result: unknown): string => {
  const lines: string[] = []
  const log = console.log
  console.log = (...args: unknown[]) => lines.push(args.join(' '))
  try {
    renderStatus(null, result as any)
  } finally {
    console.log = log
  }
  return lines.join('\n')
}

const projectDeployments = {
  stages: [
    {
      branch: 'main',
      autoDeployOnPush: false,
      deployments: [{ status: 'suspended', statusReason: 'awaiting_approval' }],
    },
  ],
}

describe('cloud status hints', () => {
  beforeEach(() => {
    context = { token: 'user-token', projectId: 'proj_1' }
    invoked.length = 0
    responses = {
      'cloud:getProjectStatus': { exists: true, projectName: 'Acme' },
      'cloud:getProjectDeployments': projectDeployments,
    }
  })

  test('adds the auto-deploy hint when a deployment is waiting', async () => {
    const result = await run({})
    assert.deepStrictEqual(result.hints, [
      'waiting for approval — auto-deploy is off (pikku cloud deploy auto on -b main)',
    ])
    assert.deepStrictEqual(invoked, [
      'cloud:getProjectStatus',
      'cloud:getProjectDeployments',
    ])
  })

  test('does not ask when the project does not exist', async () => {
    responses['cloud:getProjectStatus'] = { exists: false }
    const result = await run({})
    assert.deepStrictEqual(result.hints, [])
    assert.deepStrictEqual(invoked, ['cloud:getProjectStatus'])
  })

  test('renders the hint under the status rows', () => {
    const out = printed({
      projectId: 'proj_1',
      status: { exists: true, projectName: 'Acme' },
      hints: ['auto-deploy is off'],
    })
    assert.match(out, /auto-deploy is off/)
  })

  test('refuses without a login', async () => {
    context.token = null
    await assert.rejects(() => run({}), /pikku cloud login/)
    assert.strictEqual(invoked.length, 0)
  })
})
