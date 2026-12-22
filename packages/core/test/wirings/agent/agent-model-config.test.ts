import { describe, test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert'
import {
  resolveAgentModel,
  resolveModelAlias,
  resolveModelConfig,
} from '../../../src/wirings/agent/agent-model-config.js'
import { pikkuState, resetPikkuState } from '../../../src/pikku-state.js'

const setAliases = (aliases: Record<string, string>) =>
  pikkuState(null, 'agent', 'modelAliases', aliases)

beforeEach(() => {
  resetPikkuState()
  delete process.env.PIKKU_MODEL_ALIASES
})

afterEach(() => {
  delete process.env.PIKKU_MODEL_ALIASES
})

describe('resolveModelConfig', () => {
  test('passes through the provider-qualified agent model', () => {
    const result = resolveModelConfig('testAgent', {
      model: 'anthropic/claude-3',
      temperature: 0.7,
    })
    assert.strictEqual(result.model, 'anthropic/claude-3')
    assert.strictEqual(result.temperature, 0.7)
  })

  test('passes through temperature and maxSteps from the agent', () => {
    const result = resolveModelConfig('testAgent', {
      model: 'openai/gpt-4',
      temperature: 0.3,
      maxSteps: 10,
    })
    assert.strictEqual(result.model, 'openai/gpt-4')
    assert.strictEqual(result.temperature, 0.3)
    assert.strictEqual(result.maxSteps, 10)
  })

  test('leaves temperature and maxSteps undefined when not set', () => {
    const result = resolveModelConfig('testAgent', { model: 'openai/gpt-4' })
    assert.strictEqual(result.model, 'openai/gpt-4')
    assert.strictEqual(result.temperature, undefined)
    assert.strictEqual(result.maxSteps, undefined)
  })

  test('resolves an aliased agent model through the table', () => {
    setAliases({ cheap: 'openai/gpt-5-mini' })
    const result = resolveModelConfig('testAgent', {
      model: 'cheap',
      temperature: 0.2,
    })
    assert.strictEqual(result.model, 'openai/gpt-5-mini')
    assert.strictEqual(result.temperature, 0.2)
  })
})

describe('resolveModelAlias', () => {
  test('a provider-qualified model is never treated as an alias', () => {
    setAliases({ 'openai/gpt-4': 'anthropic/claude-3' })
    assert.strictEqual(resolveModelAlias('openai/gpt-4'), 'openai/gpt-4')
  })

  test('an alias resolves to its provider-qualified model', () => {
    setAliases({
      cheap: 'openai/gpt-5-mini',
      tool: 'anthropic/claude-sonnet-5',
    })
    assert.strictEqual(resolveModelAlias('cheap'), 'openai/gpt-5-mini')
    assert.strictEqual(resolveModelAlias('tool'), 'anthropic/claude-sonnet-5')
  })

  test('PIKKU_MODEL_ALIASES beats the generated table', () => {
    setAliases({ cheap: 'openai/gpt-5-mini' })
    process.env.PIKKU_MODEL_ALIASES = 'cheap:anthropic/claude-haiku-4-5'
    assert.strictEqual(resolveModelAlias('cheap'), 'anthropic/claude-haiku-4-5')
  })

  test('an env override splits on the first colon only', () => {
    // A model id may itself contain a colon — `ollama/qwen2.5:7b` is the shape
    // the runner's own error message cites. It stays provider-qualified so the
    // resolved value is one `VercelAgentRunner.parseModel` would accept; a
    // bare `bedrock:nova-lite:1` would pass here and fail the moment anything
    // tried to use it.
    process.env.PIKKU_MODEL_ALIASES = 'cheap:ollama/qwen2.5:7b'
    assert.strictEqual(resolveModelAlias('cheap'), 'ollama/qwen2.5:7b')
  })

  test('an env override leaves aliases it does not name alone', () => {
    setAliases({ cheap: 'openai/gpt-5-mini', tool: 'openai/gpt-5' })
    process.env.PIKKU_MODEL_ALIASES = 'cheap:openai/gpt-5-nano'
    assert.strictEqual(resolveModelAlias('tool'), 'openai/gpt-5')
  })

  test('an unknown alias throws rather than reaching a provider', () => {
    setAliases({ cheap: 'openai/gpt-5-mini' })
    assert.throws(() => resolveModelAlias('expensive'), /expensive/)
  })

  test('the error names the aliases that do exist', () => {
    setAliases({ cheap: 'openai/gpt-5-mini', tool: 'openai/gpt-5' })
    assert.throws(() => resolveModelAlias('exspensive'), /cheap, tool/)
  })
})

describe('resolveAgentModel', () => {
  const agent = { model: 'fast', temperature: 0.1, maxSteps: 3 }
  const definition = { name: 'Fast', description: 'Short answers' }
  const options = {
    packageName: null,
    tools: false,
    stream: false,
    json_schema: false,
  }

  test('ordinary agents keep config, environment and per-run overrides', async () => {
    setAliases({ fast: 'test/config' })
    process.env.PIKKU_MODEL_ALIASES = 'fast:test/env'
    assert.deepEqual(await resolveAgentModel('chat', agent, options), {
      ...agent,
      model: 'test/env',
    })
    assert.deepEqual(
      await resolveAgentModel('chat', agent, {
        ...options,
        override: 'test/override',
      }),
      {
        ...agent,
        model: 'test/override',
      }
    )
  })

  test('an addon resolves its own declaration and the host selects the default', async () => {
    pikkuState('addon', 'agent', 'modelDefinitions', { fast: definition })
    const resolved = await resolveAgentModel('chat', agent, {
      ...options,
      packageName: 'addon',
      resolver: async (request) => {
        assert.deepEqual(request, {
          agentName: 'chat',
          packageName: 'addon',
          alias: 'fast',
          definition,
        })
        return { model: 'provider/default', capabilities: ['tools'] }
      },
    })
    assert.deepEqual(resolved, { ...agent, model: 'provider/default' })
  })

  test('a declaration cannot silently use a config or environment binding', async () => {
    pikkuState(null, 'agent', 'modelDefinitions', { fast: definition })
    setAliases({ fast: 'test/config' })
    process.env.PIKKU_MODEL_ALIASES = 'fast:test/env'
    await assert.rejects(
      resolveAgentModel('chat', agent, options),
      /agentModelResolver/
    )
    await assert.rejects(
      resolveAgentModel('chat', { model: 'toString' }, options),
      /undeclared/
    )
    await assert.rejects(
      resolveAgentModel('chat', agent, {
        ...options,
        resolver: async () => ({ model: 'otherAlias', capabilities: [] }),
      }),
      /provider-qualified/
    )
  })

  for (const capability of ['stream', 'tools', 'json_schema'] as const) {
    test(`checks the declaration and selected target for ${capability}`, async () => {
      const request = {
        ...options,
        [capability]: true,
        resolver: async () => ({ model: 'test/default', capabilities: [] }),
      }
      pikkuState(null, 'agent', 'modelDefinitions', { fast: definition })
      await assert.rejects(
        resolveAgentModel('chat', agent, request),
        /must declare/
      )
      pikkuState(null, 'agent', 'modelDefinitions', {
        fast: { ...definition, capabilities: [capability] },
      })
      await assert.rejects(resolveAgentModel('chat', agent, request), /lacks/)
      const resolved = await resolveAgentModel('chat', agent, {
        ...request,
        resolver: async () => ({
          model: 'test/new',
          capabilities: [capability],
        }),
      })
      assert.equal(resolved.model, 'test/new')
    })
  }
})
