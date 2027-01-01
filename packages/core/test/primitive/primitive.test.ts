import { test } from 'node:test'
import { z } from 'zod'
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
    () => Reflect.apply(invalid, undefined, [{ input: document }]),
    /Missing primitive field: unknown/
  )
})

test('a service primitive returns the validated handler without running it', () => {
  const defineDetector = definePrimitive({
    kind: 'detector',
    schema: z.strictObject({
      name: z.string().min(1),
      detect: z.custom<(text: string) => boolean>(
        (fn) => typeof fn === 'function'
      ),
    }),
    register: { service: 'detectors' },
  })
  const detect = () => assert.fail('unexpected dispatch')
  const value = defineDetector({ name: 'sample', detect })
  assert.deepEqual(value, { name: 'sample', detect })
  assert.throws(() => {
    // @ts-expect-error a registration must include the handler
    defineDetector({ name: 'missing' })
  }, z.ZodError)
})

test('a mapped title or description may be left out of a declaration', () => {
  type Config = { title?: string; about?: string }
  const defineStep = definePrimitive({
    kind: 'step',
    schema: { parse: (config: unknown) => config as Config },
    extends: defineSystem,
    defaults: { func: () => {}, requires: [], produces: [] },
    map: { title: { from: 'title' }, description: { from: 'about' } },
  })
  const step = defineStep({ about: 'Adds up what is needed.' })
  assert.equal(step.description, 'Adds up what is needed.')
  assert.ok(!('title' in step))
  // @ts-expect-error words are text
  defineSystem({ requires: [], produces: [], func: () => {}, title: 1 })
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

import {
  defineWorldSystems,
  wireWorld,
  validateWorld,
} from '../../src/primitive/index.js'

test('composition checks inputs and group activation without dispatching handlers', () => {
  const text = defineComponent({ name: 'text', schema: String })
  const tone = defineComponent({ name: 'tone', schema: String })
  const func = () => {
    throw new Error('must never run')
  }
  const score = defineSystem({ requires: [text], produces: [tone], func })
  const report = defineSystem({ requires: [tone], produces: [], func })
  const writing = defineWorldSystems({ score })
  const world = wireWorld({
    inputs: [text],
    systems: { report, nested: { writing } },
  })
  assert.equal(world.systems.nested.writing.score, score)
  assert.deepEqual(world.levels, [['nested.writing.score'], ['report']])
  assert.throws(
    () => validateWorld(world.graph, ['nested']),
    /report.*tone.*nested.writing.score/
  )
  assert.throws(() => validateWorld(world.graph, ['nest']), /Unknown world/)
  assert.deepEqual(validateWorld(world.graph, ['nested', 'report']), [])
  assert.throws(
    () => wireWorld({ inputs: [text], systems: { score, again: score } }),
    /Duplicate system/
  )
  assert.throws(
    () => wireWorld({ inputs: [{ name: 'text' }], systems: { score } }),
    /Missing input/
  )
  const loop = defineSystem({ requires: [tone], produces: [text], func })
  assert.throws(
    () => wireWorld({ inputs: [], systems: { score, loop } }),
    /cycle/
  )
  const backup = defineSystem({ requires: [text], produces: [tone], func })
  const redundant = wireWorld({
    inputs: [text],
    systems: { score, backup, report },
  })
  assert.deepEqual(validateWorld(redundant.graph, ['score']), [
    ['backup'],
    ['report'],
  ])
})
