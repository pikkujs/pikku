import assert from 'node:assert/strict'
import { createLocalServices } from '#pikku/pikku-local-services.gen.js'
import { requiredNamedServices } from '#pikku/pikku-services.gen.js'
import { runPikkuFunc } from '@pikku/core/function'
import {
  createConfig,
  createSingletonServices,
  createWireServices,
} from './services.js'

assert.deepEqual(
  { ...requiredNamedServices.timeSeries },
  { health: true, unused: false }
)

const config = await createConfig()
const singletonServices = await createSingletonServices(
  config,
  await createLocalServices({})
)

const record = (user: string, heartRate: number, mood: string) =>
  runPikkuFunc<any, any>('rpc', 'recordHealth', 'recordHealth', {
    singletonServices,
    createWireServices,
    data: () => ({ user, heartRate, mood }),
    wire: {},
  })

assert.deepEqual(await record('ada', 72, 'calm'), {
  average: 72,
  mood: 'calm',
  pulse: 72,
  names: ['vitals'],
  patients: ['ada'],
  covered: [false, true, false],
  removed: [true, false, true, false],
})
assert.deepEqual(await record('bob', 90, 'busy'), {
  average: 90,
  mood: 'busy',
  pulse: 90,
  names: ['vitals'],
  patients: ['bob'],
  covered: [false, true, false],
  removed: [true, false, true, false],
})
console.log('✓ the app and the addon keep each user’s readings apart')
