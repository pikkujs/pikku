/** Copied into the generated consumer. Exercise its bootstrap and real transport runners. */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import './.pikku/pikku-bootstrap.gen.js'
import { fetch as handle } from '@pikku/core/http'
import { getMCPToolsMeta } from '@pikku/core/mcp'
import { rpcService } from '@pikku/core/rpc'
import { pikkuState } from '@pikku/core/state'
import { runCLICommand, parseCLIArguments } from '@pikku/core/cli'
import { stopSingletonServices } from '@pikku/core/utils'
import { applyPikkuSchemas } from '@pikku/kysely'
import { createNodeSqliteKysely } from '@pikku/kysely-node-sqlite'
import { fixtureCatalog } from '@pikku/addon-ai'
import { createConfig, createSingletonServices } from './src/services.js'
import { createAIServices } from './src/scaffold/ai/ai.gen.js'

const db = createNodeSqliteKysely({ filename: ':memory:' })
const tables = JSON.parse(
  await readFile(
    new URL(
      import.meta.resolve('@pikku/addon-ai/.pikku/db/pikku-db-meta.gen.json')
    ),
    'utf8'
  )
)
try {
  await applyPikkuSchemas(db, [{ name: 'ai', tables }])
  const { aiGateway } = createAIServices(db, {
    installationId: 'test',
    writerId: 'primary',
  })
  const services = await createSingletonServices(await createConfig(), {
    aiGateway,
  })
  const { token } = await aiGateway.bootstrap({ tenantId: 'a', subjectId: 'a' })
  const account = await aiGateway.connect(token)
  await account.importPrices({
    snapshot: fixtureCatalog,
    idempotencyKey: 'snapshot',
  })
  await account.activatePrices({
    version: fixtureCatalog.version,
    expectedVersion: null,
    idempotencyKey: 'activate',
  })
  await account.putRoute({
    idempotencyKey: 'route',
    expectedRevision: 0,
    route: {
      id: 'fixture/approved',
      enabled: true,
      provider: 'fixture.chat',
      upstreamModel: 'sample',
      credentialRef: 'primary',
      mode: 'metered',
      payer: 'byok',
      capabilities: ['chat'],
      cache: 'read-write',
      maxInputTokens: 100,
      maxOutputTokens: 12,
      timeoutMs: 1000,
    },
  })
  const model = 'fixture/approved'
  const read = async (path, body, authenticate = true) => {
    const headers = new Headers()
    if (authenticate) headers.set('authorization', 'Bearer ' + token)
    if (body) headers.set('content-type', 'application/json')
    const response = await handle(
      new Request('http://localhost' + path, {
        method: body ? 'POST' : 'GET',
        headers,
        body: body ? JSON.stringify(body) : undefined,
      })
    )
    const content = await response.json()
    assert.equal(
      response.status,
      authenticate ? 200 : 401,
      JSON.stringify(content)
    )
    return content
  }
  await read('/v1/models', undefined, false)
  assert.equal((await read('/v1/models?limit=1')).items[0].id, model)
  assert.equal(
    (await read('/v1/model-capabilities/' + encodeURIComponent(model))).id,
    model
  )
  assert.equal(
    (await read('/v1/budget-status?model=' + encodeURIComponent(model)))
      .eligible,
    true
  )
  assert.equal(
    (
      await read('/v1/cost-estimates', {
        model,
        inputTokens: 100,
        outputTokens: 12,
      })
    ).upperBoundMicros,
    360
  )
  assert.equal(
    (await read('/admin/v1/usage/summary?from=1&until=12345678')).settled,
    0
  )
  const tools = Object.keys(getMCPToolsMeta()).filter((n) =>
    n.startsWith('ai:')
  )
  assert.deepEqual(tools.sort(), [
    'ai:estimateCost',
    'ai:getBudgetStatus',
    'ai:getModelCapabilities',
    'ai:getUsageSummary',
    'ai:listModels',
  ])
  const rpc = rpcService.getContextRPCService(services, {
    session: account.session,
  })
  assert.equal(
    (await rpc.invoke('ai:getModelCapabilities', { model })).id,
    model
  )
  const cli = async (...argv) => {
    const args = parseCLIArguments(
      argv,
      'pikku-gateway',
      pikkuState(null, 'cli', 'meta')
    )
    assert.deepEqual(args.errors, [])
    return runCLICommand({
      program: 'pikku-gateway',
      commandPath: args.commandPath,
      data: { ...args.positionals, ...args.options },
      session: account.session,
      singletonServices: services,
      onOutput: () => {},
    })
  }
  assert.equal((await cli('budget', 'status', '--model', model)).eligible, true)
  assert.equal((await cli('models', '--limit', '1')).items[0].id, model)
  assert.equal((await cli('capabilities', '--model', model)).id, model)
  assert.equal(
    (
      await cli(
        'estimate',
        '--model',
        model,
        '--inputTokens',
        '100',
        '--outputTokens',
        '12'
      )
    ).upperBoundMicros,
    360
  )
  assert.equal(
    (await cli('usage', '--from', '1', '--until', '12345678')).settled,
    0
  )
} finally {
  await stopSingletonServices()
  await db.destroy()
}
