import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../../', import.meta.url))

const modelProject = (t: TestContext) => {
  const cwd = mkdtempSync(join(root, 'e2e', 'agent-models-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const write = (file: string, value: string) =>
    writeFileSync(join(cwd, file), value)
  mkdirSync(join(cwd, 'src'))
  write(
    'package.json',
    JSON.stringify({
      type: 'module',
      imports: { '#pikku/*': './.pikku/*/index.ts' },
    })
  )
  write(
    'tsconfig.json',
    JSON.stringify({
      extends: '../../tsconfig.json',
      compilerOptions: { resolveJsonModule: true },
      include: ['src', 'types', '.pikku'],
    })
  )
  write(
    'pikku.config.json',
    JSON.stringify({
      backends: { api: { filter: {} } },
      schema: { supportsImportAttributes: true },
    })
  )
  mkdirSync(join(cwd, 'types'))
  write(
    'types/application-types.d.ts',
    `
    import type { CoreConfig, CoreServices, CoreSingletonServices, CoreUserSession } from '@pikku/core/types'
    export interface Config extends CoreConfig {}
    export interface UserSession extends CoreUserSession {}
    export interface SingletonServices extends CoreSingletonServices<Config> {}
    export interface Services extends CoreServices<SingletonServices> {}
  `
  )
  write(
    'src/services.ts',
    `
    import { pikkuConfig, pikkuServices, pikkuWireServices } from '#pikku/setup'
    export const createConfig = pikkuConfig(async () => ({}))
    export const createSingletonServices = pikkuServices(async (config, services) => ({ ...services, config }))
    export const createWireServices = pikkuWireServices(async () => ({}))
  `
  )
  write(
    'src/models.ts',
    `
    import { defineModel } from '#pikku/agent'

    export const reasoning = defineModel({
      name: 'Reasoning',
      description: 'Plan with tools.',
      capabilities: ['tools'],
    })
  `
  )
  return { cwd, write }
}

test('bootstrap registers model declarations without any agents', (t) => {
  const { cwd, write } = modelProject(t)
  execFileSync('bun', [join(root, 'packages/cli/dist/bin/pikku.js'), 'all'], {
    cwd,
  })
  write(
    'run.ts',
    `
    import assert from 'node:assert/strict'
    import './.pikku/pikku-bootstrap.gen.ts'
    import { getModelDefinitions } from '#pikku/agent'
    const snapshot = getModelDefinitions()
    assert.equal(snapshot.reasoning?.description, 'Plan with tools.')
    snapshot.reasoning.capabilities.push('stream')
    assert.deepEqual(getModelDefinitions().reasoning.capabilities, ['tools'])
  `
  )
  execFileSync('bun', ['./run.ts'], { cwd })
})

test('a generated agent resolves its declared alias before calling the runner', (t) => {
  const { cwd, write } = modelProject(t)
  write(
    'src/assistant.ts',
    `
    import { pikkuAgent } from '#pikku/agent'
    export const assistant = pikkuAgent({
      name: 'Assistant',
      description: 'An assistant.',
      goal: 'Answer questions.',
      auth: false,
      model: 'reasoning',
    })
  `
  )
  execFileSync('bun', [join(root, 'packages/cli/dist/bin/pikku.js'), 'all'], {
    cwd,
  })
  write(
    'run.ts',
    `
    import assert from 'node:assert/strict'
    import './.pikku/pikku-bootstrap.gen.ts'
    import { runAgent } from '#pikku/agent'
    import { streamAgent, resumeAgentSync } from '@pikku/core/agent'
    import { setSingletonServices } from '@pikku/core/state'
    import { InMemoryAgentRunStateService } from '@pikku/core/services'

    const calls = []
    let capabilities = ['tools', 'stream']
    const agentRunState = new InMemoryAgentRunStateService()
    setSingletonServices({
      logger: console,
      agentRunState,
      agentModelResolver: async ({ alias, definition, agentName }) => {
        assert.equal(alias, 'reasoning')
        assert.equal(agentName, 'assistant')
        assert.equal(definition.description, 'Plan with tools.')
        return { model: 'test/selected', capabilities }
      },
      agentRunner: {
        run: async ({ model }) => {
          calls.push(model)
          return {
            text: 'answer', toolCalls: [], toolResults: [], finishReason: 'stop',
            usage: { inputTokens: 1, outputTokens: 1 },
          }
        },
      },
    })
    const input = { message: 'Hello', threadId: 't', resourceId: 'r' }
    const result = await runAgent('assistant', input, {})
    assert.equal(result.text, 'answer')
    await assert.rejects(streamAgent('assistant', input, {}, {}), /must declare 'stream'/)
    capabilities = []
    const runId = await agentRunState.createRun({
      agentName: 'assistant', status: 'suspended', threadId: 't', resourceId: 'r',
      usage: { model: 'reasoning', inputTokens: 1, outputTokens: 1 },
      createdAt: new Date(), updatedAt: new Date(),
    })
    await assert.rejects(resumeAgentSync(runId, [], {
      sessionService: { get: () => ({ userId: 'r' }) },
    }), /lacks 'tools'/)
    await assert.rejects(runAgent('assistant', input, {}), /lacks 'tools'/)
    await assert.rejects(runAgent('assistant', { ...input, model: 'other/id' }, {}), /overrides/)
    assert.deepEqual(calls, ['test/selected'])
    console.log('verified')
  `
  )
  assert.match(
    execFileSync('bun', ['./run.ts'], { cwd, encoding: 'utf8' }),
    /verified/
  )
})
