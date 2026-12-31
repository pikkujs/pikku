import assert from 'node:assert'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const bin = fileURLToPath(
  new URL('../bin/pikku-react-email.mjs', import.meta.url)
)

describe('pikku-react-email without vite installed', () => {
  for (const command of ['build', 'watch']) {
    test(`${command} names the missing tool and exits 1`, () => {
      const cwd = mkdtempSync(join(tmpdir(), 'pikku-react-email-'))
      try {
        const { status, stderr } = spawnSync(process.execPath, [bin, command], {
          cwd,
          env: { PATH: cwd },
          encoding: 'utf8',
          timeout: 30_000,
        })
        assert.equal(status, 1, stderr)
        assert.match(stderr, /vite/)
        assert.doesNotMatch(stderr, /Unhandled|\n\s+at /)
      } finally {
        rmSync(cwd, { recursive: true, force: true })
      }
    })
  }
})
