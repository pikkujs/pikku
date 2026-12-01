import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { pikkuState, resetPikkuState } from '../../../src/pikku-state.js'
import { getOrCreatePackageSingletonServices } from '../../../src/wirings/addon/addon-runner.js'
import { wireAddon } from '../../../src/wirings/addon/wire-addon.js'

const PACKAGE = '@addon/picky'
const logger = { info() {}, warn() {}, error() {}, debug() {} }
const appTracer = { startSpan() {} }

beforeEach(() => resetPikkuState())

const servicesOf = async (factory: () => Record<string, unknown>) => {
  wireAddon({ name: 'picky', package: PACKAGE })
  pikkuState(PACKAGE, 'package', 'factories', {
    createSingletonServices: async () => factory(),
  } as never)
  const cfg = pikkuState(null, 'addons', 'packages').get('picky')!
  return (await getOrCreatePackageSingletonServices(
    PACKAGE,
    { logger, tracer: appTracer } as never,
    { namespace: 'picky', ...cfg } as never
  )) as any
}

// An addon's factory returns the services it picked. One that left `tracer`
// out ran every function it owns without a span, so a call into it ended the
// trace at whatever called it: in the live runs view, every admin call
// stopped at `rpcCaller`.
test('an addon that did not pick the tracer still runs under the app’s', async () => {
  const services = await servicesOf(() => ({ logger }))
  assert.equal(services.tracer, appTracer)
})

test('a tracer an addon returns is replaced by the app’s', async () => {
  const own = { startSpan() {} }
  const services = await servicesOf(() => ({ logger, tracer: own }))
  assert.equal(services.tracer, appTracer)
})
