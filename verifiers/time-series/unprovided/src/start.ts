import assert from 'node:assert/strict'
import { createLocalServices } from '#pikku/pikku-local-services.gen.js'
import { runPikkuFunc } from '@pikku/core/function'
import { pikkuState } from '@pikku/core/state'
import {
  createConfig,
  createSingletonServices,
  createWireServices,
} from './services.js'

const withoutFactory = process.argv.includes('--without-factory')
if (withoutFactory) {
  // What the addon registers when it declares no service factory.
  pikkuState('@pikku/verifier-time-series-addon', 'package', 'factories', null)
}

const singletonServices = await createSingletonServices(
  await createConfig(),
  await createLocalServices({})
)
assert.equal(singletonServices.timeSeries, undefined)
assert.equal(singletonServices.graph, undefined)

assert.deepEqual(
  await runPikkuFunc<any, any>('rpc', 'relay', 'relay', {
    singletonServices,
    createWireServices,
    data: () => undefined,
    wire: {},
  }),
  { hi: 'there' }
)
console.log(
  `✓ an app with no provider calls the addon ${withoutFactory ? 'without' : 'with'} a factory`
)
