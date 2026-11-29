import { after, beforeEach, describe, test } from 'node:test'
import assert from 'node:assert'
import { mock } from 'bun:test'
import * as configLib from '../../src/lib/config.js'
import * as httpLib from '../../src/lib/http.js'

/**
 * The hint is only worth fetching when a deployment is actually waiting, so the
 * read path must not grow a second RPC on the ordinary list.
 */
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

const { CloudDeployList, renderDeployList } =
  await import('../../src/functions/deploy-list.function.js')

const run = (data: Record<string, unknown>) =>
  CloudDeployList.func({} as any, data as any, {} as any)

const printed = (result: unknown): string => {
  const lines: string[] = []
  const log = console.log
  console.log = (...args: unknown[]) => lines.push(args.join(' '))
  try {
    renderDeployList(null, result as any)
  } finally {
    console.log = log
  }
  return lines.join('\n')
}

const suspendedDeployments = {
  deployments: [
    {
      deploymentId: 'dep_1',
      status: 'suspended',
      versionMajor: 1,
      versionMinor: 0,
      versionPatch: 0,
      trigger: 'push',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
  ],
}

const okDeployments = {
  deployments: [
    {
      deploymentId: 'dep_2',
      status: 'succeeded',
      versionMajor: 1,
      versionMinor: 0,
      versionPatch: 1,
      trigger: 'push',
      createdAt: '2026-01-02T00:00:00.000Z',
    },
  ],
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

describe('cloud deploy list hints', () => {
  beforeEach(() => {
    context = { token: 'user-token', projectId: 'proj_1' }
    invoked.length = 0
    responses = {
      'cloud:listStages': {
        stages: [{ branch: 'main', stageId: 'stage_1' }],
      },
      'cloud:listDeployments': suspendedDeployments,
      'cloud:getProjectDeployments': projectDeployments,
    }
  })

  test('adds the auto-deploy hint when a deployment is waiting', async () => {
    const result = await run({ branch: 'main' })
    assert.deepStrictEqual(result.hints, [
      'waiting for approval — auto-deploy is off (pikku cloud deploy auto on -b main)',
    ])
    assert.deepStrictEqual(invoked, [
      'cloud:listStages',
      'cloud:listDeployments',
      'cloud:getProjectDeployments',
    ])
  })

  test('does not ask about auto-deploy when nothing is waiting', async () => {
    responses['cloud:listDeployments'] = okDeployments
    const result = await run({ branch: 'main' })
    assert.deepStrictEqual(result.hints, [])
    assert.deepStrictEqual(invoked, [
      'cloud:listStages',
      'cloud:listDeployments',
    ])
  })

  test('renders the hint under the table', () => {
    const out = printed({
      branch: 'main',
      deployments: suspendedDeployments.deployments,
      hints: ['auto-deploy is off'],
    })
    assert.match(out, /auto-deploy is off/)
  })

  test('refuses without a login', async () => {
    context.token = null
    await assert.rejects(() => run({ branch: 'main' }), /pikku cloud login/)
    assert.strictEqual(invoked.length, 0)
  })
})
