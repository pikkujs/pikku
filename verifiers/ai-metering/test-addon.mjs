/**
 * Run against a local build of the independent addon, including an unpacked
 * release artifact. The Pikku workspace never needs a published gateway.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createOpenAI } from '@ai-sdk/openai'
import { applyPikkuSchemas } from '@pikku/kysely'
import { createNodeSqliteKysely } from '@pikku/kysely-node-sqlite'
import { VercelAgentRunner } from '@pikku/ai-vercel'

const root = resolve(process.argv[2] ?? 'node_modules/@pikku/addon-ai')
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
assert.equal(pkg.name, '@pikku/addon-ai')
const artifact = (key) =>
  pathToFileURL(join(root, pkg.exports[key].import ?? pkg.exports[key]))
const { createGateway } = await import(artifact('./database'))
const { fixtureCatalog, languageModelMeter } = await import(artifact('.'))
const tables = JSON.parse(
  await readFile(artifact('./.pikku/db/pikku-db-meta.gen.json'), 'utf8')
)

test('embedded Vercel chat uses one durable authority with no proxy hop', async (t) => {
  const db = createNodeSqliteKysely({ filename: ':memory:' })
  t.after(() => db.destroy())
  await applyPikkuSchemas(db, [{ name: 'ai', tables }])
  const installation = { installationId: 'verifier', writerId: 'original' }
  const gateway = createGateway(db, installation)
  const requests = []
  const provider = createOpenAI({
    name: 'fixture',
    apiKey: 'provider-secret',
    baseURL: 'https://fixture.invalid/v1',
    fetch: async (url, init) => {
      assert.equal(
        url instanceof URL ? url.href : url instanceof Request ? url.url : url,
        'https://fixture.invalid/v1/chat/completions'
      )
      assert.equal(
        new Headers(init.headers).get('authorization'),
        'Bearer provider-secret'
      )
      const body = JSON.parse(init.body)
      requests.push(body.model)
      assert.equal(body.max_tokens ?? body.max_completion_tokens, 12)
      const attempt = await db
        .selectFrom('aiAttempt')
        .selectAll()
        .where('state', '=', 'dispatched')
        .executeTakeFirstOrThrow()
      assert.equal(attempt.upstreamModel, body.model)
      return Response.json({
        id: 'msg-' + requests.length,
        model: body.model,
        created: 123,
        choices: [
          {
            index: 0,
            finish_reason: 'stop',
            message: { role: 'assistant', content: 'private-output' },
          },
        ],
        usage: {
          prompt_tokens: 100,
          completion_tokens: 12,
          total_tokens: 112,
          prompt_tokens_details: { cached_tokens: 60, cache_write_tokens: 10 },
          completion_tokens_details: { reasoning_tokens: 4 },
        },
      })
    },
  })
  const snapshot = structuredClone(fixtureCatalog)
  snapshot.entries.push({ ...snapshot.entries[0], model: 'second' })
  async function provision(tenantId) {
    const { token } = await gateway.bootstrap({ tenantId, subjectId: 'user' })
    const account = await gateway.connect(token)
    await account.importPrices({ idempotencyKey: 'snapshot', snapshot })
    await account.activatePrices({
      version: snapshot.version,
      idempotencyKey: 'enable',
      expectedVersion: null,
    })
    for (const model of ['sample', 'second', 'unpriced']) {
      await account.putRoute({
        idempotencyKey: model,
        expectedRevision: 0,
        route: {
          id: 'fixture/' + model,
          mode: 'metered',
          enabled: true,
          payer: 'managed',
          provider: 'fixture.chat',
          upstreamModel: model,
          credentialRef: 'primary',
          maxInputTokens: 100,
          maxOutputTokens: 12,
          timeoutMs: 10000,
          cache: 'read-write',
          capabilities: ['chat'],
        },
      })
    }
    await account.createBudget({
      idempotencyKey: 'daily',
      rule: {
        id: 'daily',
        limitMicros: 180,
        model: 'fixture/sample',
        period: '1d',
        enforcement: 'settled',
      },
    })
    return { account, token }
  }
  const first = await provision('one')
  const other = await provision('two')
  const base = new VercelAgentRunner({ fixture: (name) => provider.chat(name) })
  const chat = (account, model, idempotencyKey, measureInput) =>
    base
      .withMetering(
        languageModelMeter(
          account,
          () => ({
            idempotencyKey,
            fingerprint: 'f'.repeat(64),
          }),
          measureInput
        )
      )
      .run({
        model: 'fixture/' + model,
        instructions: 'be helpful',
        messages: [
          {
            id: 'm',
            role: 'user',
            content: 'private-prompt',
            createdAt: new Date(),
          },
        ],
        maxSteps: 1,
        tools: [],
        toolChoice: 'auto',
      })

  const result = await chat(first.account, 'sample', 'request')
  assert.equal(result.cost, 0.00018)
  assert.deepEqual(requests, ['sample'])
  const restarted = await createGateway(db, installation).connect(first.token)
  const status = await restarted.getBudgetStatus({ model: 'fixture/sample' })
  assert.equal(status.eligible, false)
  assert.equal(status.limits[0].settledMicros, 180)
  await assert.rejects(chat(restarted, 'sample', 'request'), {
    code: 'attempt_exists',
  })
  await assert.rejects(chat(restarted, 'sample', 'another'), {
    code: 'budget_exhausted',
  })
  await assert.rejects(chat(restarted, 'unpriced', 'unknown'), {
    code: 'price_unavailable',
  })
  assert.deepEqual(requests, ['sample'])
  await restarted.createBudget({
    idempotencyKey: 'strict',
    rule: {
      id: 'strict',
      model: 'fixture/second',
      period: '1d',
      enforcement: 'reserved',
      limitMicros: 360,
    },
  })
  await assert.rejects(chat(restarted, 'second', 'missing-measurement'), {
    code: 'invalid_request',
  })
  await assert.rejects(
    chat(restarted, 'second', 'too-large', () => 101),
    { code: 'invalid_request' }
  )
  assert.deepEqual(requests, ['sample'])
  await chat(restarted, 'second', 'other-model', ({ prompt }) => {
    assert.ok(prompt.some((m) => m.role === 'user'))
    // This synthetic endpoint always bills exactly 100 input tokens.
    return 100
  })
  await chat(other.account, 'sample', 'request')
  assert.deepEqual(requests, ['sample', 'second', 'sample'])
  const events = await db.selectFrom('aiEvent').selectAll().execute()
  assert.equal(events.length, requests.length)
  assert.deepEqual(
    events.map((e) => JSON.parse(e.payload).providerCostMicros),
    [180, 180, 180]
  )
  for (const name of Object.keys(tables)) {
    const stored = JSON.stringify(
      await db.selectFrom(name).selectAll().execute()
    )
    assert.doesNotMatch(
      stored,
      /provider-secret|private-prompt|private-output|pkai_/
    )
  }
})
