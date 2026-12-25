import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  defineComponent,
  definePrimitive,
  defineSystem,
  defineWorld,
} from '../../src/primitive/index.js'

test('fixed bindings retain identity and the schema validates without starting the workflow', () => {
  const document = defineComponent({ name: 'document', schema: String })
  const verdict = defineComponent({ name: 'verdict', schema: Boolean })
  let runs = 0
  const flow = () => ++runs
  const schema = {
    parse: (config: unknown) => {
      if (!config || typeof config !== 'object' || !('input' in config))
        throw new Error('Provide input')
      return { input: document }
    },
  }
  const defineReview = definePrimitive({
    kind: 'review',
    schema,
    extends: defineSystem,
    defaults: { workflow: flow, produces: [verdict] },
    map: { requires: { wrap: 'input' } },
  })
  const review = defineReview({ input: document })
  assert.equal(review.requires[0], document)
  assert.equal(review.produces[0], verdict)
  assert.equal(review.workflow, flow)
  assert.equal(runs, 0)
  assert.throws(() => {
    // @ts-expect-error input is required and also checked at runtime
    defineReview({})
  }, /Provide input/)
  const invalid = definePrimitive({
    kind: 'review',
    schema,
    extends: defineSystem,
    defaults: { workflow: flow, produces: [verdict] },
    // @ts-expect-error only keys of the domain schema may be projected
    map: { requires: { wrap: 'unknown' } },
  })
  assert.throws(
    () => invalid({ input: document }),
    /Missing primitive field: unknown/
  )
})

test('world membership is a fixed snapshot and never starts the handler', () => {
  const watch = defineSystem({
    requires: [],
    produces: [],
    func: () => assert.fail('unexpected dispatch'),
  })
  const systems = [watch]
  const world = defineWorld({ systems })
  systems.pop()
  assert.equal(world.systems[0], watch)
  assert.ok(Object.isFrozen(world.systems))
  assert.ok(Object.isFrozen(world))
  assert.throws(
    () => defineWorld({ systems: [watch, watch] }),
    /Duplicate system/
  )
})
