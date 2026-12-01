import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  runShutdownPhases,
  shutdownOnce,
} from '../../../src/functions/commands/shutdown-phases.js'

describe('runShutdownPhases', () => {
  test('a phase that fails is logged once and the later phases still run', async () => {
    const calls: string[] = []
    const errors: string[] = []
    await runShutdownPhases(
      { error: (m: string) => errors.push(m) },
      'dev server',
      [
        [
          'beforeStop',
          async () => {
            calls.push('beforeStop')
            throw new Error('hook failed')
          },
        ],
        ['stopping singleton services', () => void calls.push('singletons')],
        [
          'stopping the server',
          async () => {
            calls.push('server')
            throw new Error('server failed')
          },
        ],
        ['afterStop', () => void calls.push('afterStop')],
      ]
    )
    assert.deepEqual(calls, ['beforeStop', 'singletons', 'server', 'afterStop'])
    assert.deepEqual(errors, [
      'Error stopping dev server (beforeStop): hook failed',
      'Error stopping dev server (stopping the server): server failed',
    ])
  })
})

describe('shutdownOnce', () => {
  test('a second entry waits for the run in progress and keeps the first exit code', async () => {
    const codes: number[] = []
    let finish!: () => void
    const shutdown = shutdownOnce(async (exitCode: number) => {
      codes.push(exitCode)
      await new Promise<void>((resolve) => (finish = resolve))
    })
    const first = shutdown(1)
    const second = shutdown(0)
    assert.equal(second, first)
    finish()
    await second
    assert.deepEqual(codes, [1])
  })
})
