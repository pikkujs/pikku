import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { describe, test } from 'node:test'
import { runProcess } from '../../src/runner/commands.js'

describe('runProcess', () => {
  test('a letter split between two reads of the output stays whole', async () => {
    const script = `process.stdout.write(Buffer.from([0xc3])); setTimeout(() => process.stdout.write(Buffer.from([0xa9])), 100)`
    assert.deepEqual(
      await runProcess(process.execPath, ['-e', script], { cwd: tmpdir() }),
      { code: 0, output: 'é' }
    )
  })
})
