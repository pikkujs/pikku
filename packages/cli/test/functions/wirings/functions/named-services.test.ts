import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import {
  namedServicePlan,
  serializeNamedServices,
} from '../../../../src/functions/wirings/functions/named-services.js'

const state = (
  ...functions: string[]
): Parameters<typeof namedServicePlan>[0] => ({
  serviceAggregation: { usedFunctions: new Set(functions) },
  namedServices: [
    {
      service: 'graph',
      name: 'social',
      file: '/src/social.ts',
      variable: 'people',
    },
    {
      service: 'graph',
      name: 'infra',
      file: '/src/infra.ts',
      variable: 'infra',
    },
    {
      service: 'messaging',
      name: 'sms',
      file: '/src/sms.ts',
      variable: 'text',
    },
    {
      service: 'messaging',
      name: 'alerts',
      file: '/src/alerts.ts',
      variable: 'alerts',
    },
    { service: 'graph', name: 'infra', funcId: 'notify' },
    { service: 'messaging', name: 'alerts', funcId: 'notify' },
    { service: 'messaging', name: '*', funcId: 'dispatch' },
    { service: 'messaging', name: 'send', funcId: 'routed' },
  ],
})

test('only retained functions contribute runtime imports to a deployment', () => {
  const unit = state('notify')
  const { required, localEmail } = namedServicePlan(unit)
  assert.deepEqual({ ...required.graph }, { social: false, infra: true })
  assert.deepEqual({ ...required.messaging }, { sms: false, alerts: true })
  assert.equal(localEmail, false)
  const code = serializeNamedServices(unit, '/gen/services.ts', {})
  assert.match(code, /typeof import\("..\/src\/social.js"\)\["people"\]/)
  assert.doesNotMatch(code, /await import\("..\/src\/(sms|social).js"/)
  assert.match(code, /await import\("..\/src\/alerts.js"/)
})

test('a retained opt-out keeps only that registry, including local email', () => {
  const { required, localEmail } = namedServicePlan(state('dispatch'))
  assert.deepEqual({ ...required.graph }, { social: false, infra: false })
  assert.deepEqual({ ...required.messaging }, { sms: true, alerts: true })
  assert.equal(localEmail, true)
})

test('routing without a static provider requires an explicit opt-out', () => {
  assert.throws(
    () => namedServicePlan(state('routed')),
    /routed.*dynamicServices/
  )
})

test('duplicate definitions and provider method collisions fail generation', () => {
  for (const name of ['infra', 'connect', 'temporal', '__proto__', '*']) {
    const unit = state()
    unit.namedServices!.push({
      service: 'graph',
      name,
      file: '/other.ts',
      variable: 'other',
    })
    assert.throws(() => namedServicePlan(unit), /named service/)
  }
})

test('a retained registration cannot initialize a pruned sibling', () => {
  const unit = state('notify')
  unit.namedServices!.push({
    service: 'messaging',
    name: 'other',
    file: '/src/alerts.ts',
    variable: 'other',
  })
  assert.throws(() => namedServicePlan(unit), /other.*own module/)
})

test('the named graph registry keeps the provider history store', () => {
  const code = serializeNamedServices(state('notify'), '/gen/services.ts', {})
  assert.match(code, /temporal: graph\.temporal,/)
  assert.doesNotMatch(code, /graph\.temporal\.bind/)
})
