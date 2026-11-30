import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { runShutdownPhases } from '../../../src/functions/commands/shutdown-phases.js'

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
