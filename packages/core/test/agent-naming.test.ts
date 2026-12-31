import { before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { join, dirname } from 'node:path'

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const reportPath = join(
  mkdtempSync(join(tmpdir(), 'pikku-core-api-report-')),
  'api-report.md'
)

// #596 reserves Agent* for the runtime. Keep both AI domains explicit.
const GATEWAY_CONTRACTS = new Set([
  'AIGatewayAttempt',
  'AIGatewayCacheService',
  'AIGatewayDelivery',
  'AIGatewayModelAssignment',
  'AIGatewayPrice',
  'AIGatewayReceipt',
  'AIGatewayRevision',
  'AIGatewayService',
  'AIGatewayUsageService',
])

const PROVIDER_SYMBOLS = new Set([
  'AIEmbeddingService',
  'AIEmbedManyParams',
  'AIEmbedManyResult',
  'AIEmbedParams',
  'AIEmbedResult',
  'AIGenerateImageParams',
  'AIGenerateImagePrompt',
  'AIGenerateImageResult',
  'AIGenerateSpeechParams',
  'AIGenerateSpeechResult',
  'AIProviderAuthError',
  'AIProviderNotConfiguredError',
  'AIProviderOptions',
  'AIRerankParams',
  'AIRerankResult',
  'AITranscriptionParams',
  'AITranscriptionResult',
])

describe('the agent runtime is not exported under the AI name', () => {
  before(
    () => {
      execFileSync(
        'npx',
        [
          'tsx',
          join(packageRoot, 'scripts', 'generate-api-report.mts'),
          reportPath,
        ],
        { cwd: packageRoot, stdio: 'pipe' }
      )
    },
    { timeout: 180_000 }
  )

  test('the gateway exports exactly its storage interfaces through services', () => {
    const report = readFileSync(reportPath, 'utf-8')
    const services = report.split('## ./services\n')[1]?.split('\n## ')[0]
    assert.ok(services, 'missing services entry point')
    const interfaces = services.matchAll(/^export interface (AIGateway\w+)/gm)
    assert.deepEqual(
      new Set([...interfaces].map((match) => match[1])),
      GATEWAY_CONTRACTS
    )
  })

  test('every AI* symbol is a provider wrapper or a gateway storage contract', () => {
    const report = readFileSync(reportPath, 'utf-8')
    const found = new Set(report.match(/\bAI[A-Z][A-Za-z]*/g) ?? [])
    const strays = [...found].filter(
      (name) => !PROVIDER_SYMBOLS.has(name) && !GATEWAY_CONTRACTS.has(name)
    )
    assert.deepEqual(
      strays,
      [],
      'Use Agent* for agent runtime symbols. Review new provider and gateway names explicitly.'
    )
  })

  test('the agent entry points are the renamed ones', () => {
    const { exports } = JSON.parse(
      readFileSync(join(packageRoot, 'package.json'), 'utf-8')
    )

    assert.ok(exports['./agent'], 'expected the ./agent entry point')
    assert.ok(
      exports['./agent-scorer'],
      'expected the ./agent-scorer entry point'
    )
    assert.equal(exports['./ai-agent'], undefined)
    assert.equal(exports['./ai-scorer'], undefined)
  })
})
