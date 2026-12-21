import assert from 'node:assert/strict'
import { test } from 'node:test'
import { serializeAI } from '../../../../src/functions/wirings/ai/serialize-ai.js'

const leaf = (name: string) => '#pikku/' + name
test('embedded AI keeps the default surface private and binds the host database', () => {
  const source = serializeAI(leaf, {}, '')
  assert.match(source, /wireAddon\(/)
  assert.match(source, /createAIServices/)
  assert.match(source, /createGateway\(/)
  assert.match(source, /defineSystemRole\(/)
  assert.match(source, /gateway:inference:invoke/)
  assert.doesNotMatch(
    source,
    /wireHTTP|wireCLI|wireRemoteAddon|mcp:|expose:|priceVersion|credentialRef|apiKey|ai-vercel/
  )
  assert.equal(source, serializeAI(leaf, {}, ''))
})

test('opt-in read bindings preserve the global prefix without exposing management', () => {
  const source = serializeAI(
    leaf,
    { http: true, rpc: true, cli: true, mcp: true },
    '/api'
  )
  for (const read of [
    'listModels',
    'getModelCapabilities',
    'estimateCost',
    'getBudgetStatus',
    'getUsageSummary',
  ])
    assert.match(source, new RegExp('ai:' + read))
  assert.match(source, /mcp: \[/)
  assert.match(source, /expose: \[/)
  assert.match(source, /wireCLI\(/)
  assert.match(source, /\/api\/v1\/budget-status/)
  assert.doesNotMatch(
    source,
    /createKey|applyPolicy|admit|settle|commit|revokeKey|auth: false/
  )
  const noBudget = serializeAI(
    leaf,
    { budgets: false, mcp: true, http: true, cli: true, rpc: true },
    ''
  )
  assert.doesNotMatch(noBudget, /getBudgetStatus/)
})

test('remote config uses a server secret reference and has no ledger, provider or public transport', () => {
  const source = serializeAI(leaf, { remote: true }, '')
  assert.match(source, /wireRemoteAddon\(/)
  assert.match(source, /PIKKU_AI_URL/)
  assert.match(source, /PIKKU_AI_TOKEN/)
  assert.doesNotMatch(
    source,
    /createGateway|defineTables|wireHTTP|wireCLI|wireAddon\(|expose:|localhost|https:\/\//
  )
})
