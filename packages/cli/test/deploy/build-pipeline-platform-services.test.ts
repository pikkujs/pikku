import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { runBuildPipeline } from '../../src/deploy/build-pipeline.js'
import { PikkuPlatformServicesIgnoredError } from '../../src/deploy/platform-services.js'

describe('runBuildPipeline with --platformServices', () => {
  test('refuses modules the provider does not take before anything is analyzed or written, even with no units to build', async () => {
    const base = join(import.meta.dir, '..', '..', '.tmp')
    mkdirSync(base, { recursive: true })
    const projectDir = mkdtempSync(join(base, 'pipeline-platform-'))
    try {
      await assert.rejects(
        runBuildPipeline({
          projectDir,
          projectId: 'p',
          provider: { name: 'plain', deployDirName: 'plain' } as never,
          // Never read: the refusal comes first.
          inspectorState: {} as never,
          getEntryContext: () => ({}),
          platformServices: ['/host/nats.js'],
          logger: { info() {}, warn() {}, error() {} } as never,
          bundler: {} as never,
        } as never),
        (error: Error) => {
          assert.ok(error instanceof PikkuPlatformServicesIgnoredError)
          assert.match(
            error.message,
            /Deploy provider 'plain' does not take --platformServices/
          )
          return true
        }
      )
      assert.equal(existsSync(join(projectDir, '.deploy')), false)
    } finally {
      rmSync(projectDir, { recursive: true, force: true })
    }
  })
})
