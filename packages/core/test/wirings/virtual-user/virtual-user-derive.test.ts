import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { deriveCatalogue } from '../../../src/wirings/virtual-user/virtual-user-derive.js'
import { virtualUserTarget } from '../../../src/wirings/virtual-user/virtual-user-target.js'
import type { FunctionsMeta } from '../../../src/function/function-meta.types.js'
import type {
  ScenarioVirtualUser,
  ScenarioHttpResponse,
} from '../../../src/services/virtual-users-service.js'

/**
 * `expose: true` by default, because these fixtures stand for functions a
 * virtual user could actually call. The two cases that matter — explicitly
 * unexposed, and the far commoner un-annotated — are spelled out where they
 * are tested.
 */
const fn = (
  extra: Partial<FunctionsMeta[string]> = {}
): FunctionsMeta[string] =>
  ({
    pikkuFuncId: 'f',
    inputSchemaName: null,
    outputSchemaName: null,
    expose: true,
    ...extra,
  }) as FunctionsMeta[string]

describe('deriving the catalogue from generated meta', () => {
  const functions: FunctionsMeta = {
    createProject: fn({
      description: 'Create a project',
      inputSchemaName: 'CreateProjectInput',
      outputSchemaName: 'CreateProjectOutput',
      scopes: ['org:admin', 'org:admin'],
      tags: ['projects'],
    }),
    getProject: fn({ readonly: true, summary: 'Read a project' }),
    deployStage: fn({ approvalRequired: true }),
    internalReindex: fn({ expose: false }),
    // No `expose` at all — the shape almost half the e2e app's functions are
    // in, and the one that used to reach the model and 404.
    agentCaller: fn({ expose: undefined }),
    userSeesTheDashboard: fn({ scenarioStep: true }),
    onboardingScenario: fn({ scenario: true }),
    // The two subjects nobody signs in as. Both spelled with `expose: true` on
    // purpose: the point is that being marked as a step kind is what withholds
    // them, so the exclusion survives someone exposing one by mistake.
    trialHasExpired: fn({ scenarioStep: true, scenarioStepKind: 'platform' }),
    stripeWebhookArrives: fn({
      scenarioStep: true,
      scenarioStepKind: 'addon',
      scenarioStepAddon: 'stripe',
    }),
  }

  const schemas = {
    CreateProjectInput: {
      type: 'object',
      properties: { name: { type: 'string' }, orgId: { type: 'string' } },
      required: ['name'],
    },
    CreateProjectOutput: {
      type: 'object',
      properties: { projectId: { type: 'string' } },
    },
  }

  test('an rpc arrives with its schema, scopes and gates attached', () => {
    const [entry] = deriveCatalogue(functions, schemas)
    assert.deepEqual(entry, {
      name: 'createProject',
      description: 'Create a project',
      readonly: undefined,
      approvalRequired: undefined,
      scopes: ['org:admin'],
      tags: ['projects'],
      inputKeys: ['name', 'orgId'],
      outputKeys: ['projectId'],
      inputSchema: schemas.CreateProjectInput,
      outputSchema: schemas.CreateProjectOutput,
    })
  })

  test('nothing that cannot be called over the wire is offered', () => {
    const names = deriveCatalogue(functions, schemas).map((e) => e.name)
    assert.deepEqual(names, [
      'createProject',
      'getProject',
      'deployStage',
      // internalReindex is not exposed and agentCaller was never put on the rpc
      // transport at all; the scenario body and its step are not shipped.
    ])
  })

  // Found by running one: 4 of 11 calls in the first live run were 404s, all of
  // them functions with no `expose` annotation. Absent has to mean no.
  test('a function that was never exposed is not offered either', () => {
    const names = deriveCatalogue(functions, schemas).map((e) => e.name)
    assert.ok(!names.includes('agentCaller'))
  })

  // Oracle integrity, not tidiness. A virtual user that can invoke "Stripe's
  // webhook arrives" forges its own payment success, and every finding
  // downstream of that is worthless — so this is enforced at derivation rather
  // than left to whoever remembers not to expose a step.
  test('the platform and an addon are not things a virtual user can be', () => {
    const names = deriveCatalogue(functions, schemas).map((e) => e.name)
    assert.ok(!names.includes('trialHasExpired'))
    assert.ok(!names.includes('stripeWebhookArrives'))
  })

  test('a platform or addon step is withheld by the scenarioStep flag every step carries, kind or not', () => {
    const names = deriveCatalogue(
      {
        stripeWebhookArrives: fn({
          scenarioStep: true,
          scenarioStepKind: 'addon',
        }),
      },
      {}
    ).map((e) => e.name)
    assert.deepEqual(names, [])
  })

  test('an approval gate and a readonly flag survive the trip', () => {
    const entries = deriveCatalogue(functions, schemas)
    assert.equal(entries.find((e) => e.name === 'getProject')?.readonly, true)
    assert.equal(
      entries.find((e) => e.name === 'deployStage')?.approvalRequired,
      true
    )
  })

  test('a summary stands in when nobody wrote a description', () => {
    const entries = deriveCatalogue(functions, schemas)
    assert.equal(
      entries.find((e) => e.name === 'getProject')?.description,
      'Read a project'
    )
  })

  test('a missing schema is absent rather than invented', () => {
    const entries = deriveCatalogue(
      { orphan: fn({ inputSchemaName: 'NotGenerated' }) },
      {}
    )
    assert.equal(entries[0]!.inputSchema, undefined)
    assert.equal(entries[0]!.inputKeys, undefined)
  })

  test('meta the project never produced derives an empty catalogue, not a crash', () => {
    assert.deepEqual(deriveCatalogue({} as FunctionsMeta), [])
  })
})

describe('driving a virtual user through a signed-in virtual user', () => {
  const response: ScenarioHttpResponse = {
    status: 200,
    ok: true,
    body: {},
    serialized: '{}',
  }

  const stubVirtualUser = (
    overrides: Partial<ScenarioVirtualUser> = {}
  ): ScenarioVirtualUser =>
    ({
      name: 'orgAdmin',
      email: 'admin@virtualuser.invalid',
      invoke: async () => ({}),
      invokeRaw: async () => response,
      converse: async () => ({ passed: true, reasoning: 'ok', transcript: [] }),
      sessionRoles: async () => [],
      ...overrides,
    }) as ScenarioVirtualUser

  test('a call goes out as the virtual user, and a refusal comes back as data', async () => {
    const seen: unknown[] = []
    const target = virtualUserTarget(
      stubVirtualUser({
        invokeRaw: async (rpcName: string, data: unknown) => {
          seen.push([rpcName, data])
          return { status: 403, ok: false, body: {}, serialized: '{}' }
        },
      })
    )

    const result = await target.call('createProject', { name: 'x' })
    assert.deepEqual(seen, [['createProject', { name: 'x' }]])
    assert.equal(result.status, 403)
  })

  test('an app with no agents gives its users nobody to talk to', () => {
    assert.equal(virtualUserTarget(stubVirtualUser()).talkTo, undefined)
  })

  test('an agent it was told about is reached in virtual user', async () => {
    let asked: unknown = null
    const target = virtualUserTarget(
      stubVirtualUser({
        converse: async (options: unknown) => {
          asked = options
          return { passed: true, reasoning: 'sorted', transcript: [] }
        },
      }),
      { agents: ['support'], model: 'test-model' }
    )

    const verdict = await target.talkTo!('support', 'cancel my plan')
    assert.equal(verdict.passed, true)
    assert.deepEqual(asked, {
      agent: 'support',
      task: 'cancel my plan',
      evaluate: 'The assistant did what was asked: cancel my plan',
      model: 'test-model',
    })
  })

  test('an agent it invented is answered, not dialled', async () => {
    let called = false
    const target = virtualUserTarget(
      stubVirtualUser({
        converse: async () => {
          called = true
          return { passed: true, reasoning: '', transcript: [] }
        },
      }),
      { agents: ['support'] }
    )

    const verdict = await target.talkTo!('concierge', 'anything')
    assert.equal(called, false)
    assert.equal(verdict.passed, false)
    assert.match(verdict.reasoning, /no assistant called 'concierge'/)
  })
})

// An adversarial run's transcript is working exploits against this same app,
// and a schedule outlives the run that wrote it. Neither belongs in the hands
// of the thing being run.
test('a virtual user is never offered the machinery that runs virtual users', () => {
  const catalogue = deriveCatalogue({
    runVirtualUser: {
      name: 'runVirtualUser',
      expose: true,
      scopes: ['virtualUser:run'],
    },
    getVirtualUserRunSteps: {
      name: 'getVirtualUserRunSteps',
      expose: true,
      scopes: ['virtualUser:read'],
    },
    listBookings: {
      name: 'listBookings',
      expose: true,
      scopes: ['bookings:read'],
    },
  } as any)

  assert.deepEqual(
    catalogue.map((entry) => entry.name),
    ['listBookings']
  )
})
