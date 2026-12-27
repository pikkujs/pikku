import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import {
  emailsWatchScript,
  startEmailsWatch,
} from '../../../src/functions/commands/dev-emails.js'

const roots: string[] = []
after(() =>
  roots.forEach((root) => rmSync(root, { recursive: true, force: true }))
)

const project = (scripts?: Record<string, string>) => {
  const root = mkdtempSync(join(tmpdir(), 'pikku-dev-emails-'))
  roots.push(root)
  if (scripts) {
    mkdirSync(join(root, 'packages/emails'), { recursive: true })
    writeFileSync(
      join(root, 'packages/emails/package.json'),
      JSON.stringify({ name: 'emails', scripts })
    )
  }
  return root
}

const logger = { info() {}, error() {}, debug() {}, warn() {} } as never

describe('pikku dev and the emails package', () => {
  test('has nothing to run without an emails package or a watch script', () => {
    assert.equal(emailsWatchScript(project()), undefined)
    assert.equal(emailsWatchScript(project({ build: 'x' })), undefined)
    assert.equal(startEmailsWatch({ rootDir: project(), logger }), undefined)
  })

  test("runs the package's own watch script and prefixes what it prints", async () => {
    const root = project({ watch: 'node -e "console.log(\'rebuilt\')"' })
    assert.equal(emailsWatchScript(root), 'watch')
    const lines: string[] = []
    const log = console.log
    console.log = (line: string) => lines.push(line)
    try {
      const running = startEmailsWatch({ rootDir: root, logger })
      assert.ok(running)
      for (let i = 0; i < 100 && !lines.includes('[emails] rebuilt'); i++) {
        await new Promise((done) => setTimeout(done, 50))
      }
      running!.stop()
    } finally {
      console.log = log
    }
    assert.ok(lines.includes('[emails] rebuilt'), lines.join('\n'))
  })
})
