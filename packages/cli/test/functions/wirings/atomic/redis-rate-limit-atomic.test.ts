import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { inspect, createRecordingLogger } from '@pikku/inspector/native'
import { compileAtomic } from '../../../../src/functions/wirings/atomic/serialize-atomic.js'
import { atomicFunctions } from '../../../../../services/redis/src/rate-limit.atomic.compiled.js'

const source = fileURLToPath(
  new URL(
    '../../../../../services/redis/src/rate-limit.atomic.ts',
    import.meta.url
  )
)

test("the rate limiter's committed body is what the compiler makes of it", async () => {
  const state = await inspect(createRecordingLogger(), [source], {
    rootDir: dirname(source),
  })
  const compiled = compileAtomic(state.atomicFunctions![0]!)
  const [{ keys, lua }] = atomicFunctions
  assert.deepEqual(
    { keys, lua },
    compiled,
    `Put this in rate-limit.atomic.compiled.ts:\n${JSON.stringify(compiled)}`
  )
})
