import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { InspectorBinaryNotFoundError } from '@pikku/inspector/native'
import { SUPPORTED_PLATFORMS, binaryPath } from '../lib/index.js'
// @ts-ignore -- plain .mjs build script, no declarations
import { PLATFORMS, targetName } from '../scripts/platforms.mjs'

const PKG_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')
const nowhere = join(tmpdir(), 'pikku-inspector-rs-no-local-build')

const prebuilt = (...targets: string[]) => {
  const dir = mkdtempSync(join(tmpdir(), 'pikku-inspector-rs-prebuilt-'))
  for (const target of targets) {
    mkdirSync(join(dir, target))
    const binary = join(dir, target, 'pikku-inspect-rs')
    writeFileSync(binary, '')
    chmodSync(binary, 0o755)
  }
  return dir
}

describe('binaryPath', () => {
  test('PIKKU_INSPECTOR_RS_BIN wins over a prebuilt binary', () => {
    const dir = prebuilt('linux-x64')
    const override = join(dir, 'override')
    writeFileSync(override, '')
    assert.equal(
      binaryPath(
        { PIKKU_INSPECTOR_RS_BIN: override },
        { platform: 'linux', arch: 'x64', prebuiltDir: dir }
      ),
      override
    )
  })

  test('picks the prebuilt binary for each platform it ships', () => {
    const dir = prebuilt(...SUPPORTED_PLATFORMS)
    for (const target of SUPPORTED_PLATFORMS) {
      const [platform, arch] = target.split('-')
      assert.equal(
        binaryPath(
          {},
          {
            platform,
            arch,
            prebuiltDir: dir,
            localBinary: nowhere,
            execPath: nowhere,
          }
        ),
        join(dir, target, 'pikku-inspect-rs')
      )
    }
  })

  test('names this package and its variable where there is no Windows binary', () => {
    assert.throws(
      () =>
        binaryPath(
          {},
          {
            platform: 'win32',
            arch: 'x64',
            localBinary: nowhere,
            execPath: nowhere,
          }
        ),
      (error: Error) =>
        error instanceof InspectorBinaryNotFoundError &&
        error.message.includes('pikku-inspect-rs') &&
        error.message.includes('no prebuilt binary') &&
        error.message.includes('PIKKU_INSPECTOR_RS_BIN')
    )
  })
})

describe('package', () => {
  const pkg = JSON.parse(readFileSync(join(PKG_DIR, 'package.json'), 'utf8'))

  test('lib/index.ts and scripts/platforms.mjs list the same targets', () => {
    assert.deepEqual(
      [...SUPPORTED_PLATFORMS].sort(),
      PLATFORMS.map(targetName).sort()
    )
  })

  test('ships prebuilt/ and refuses to publish without every binary', () => {
    assert.ok(pkg.files.includes('prebuilt'))
    assert.match(pkg.scripts.prepublishOnly, /check-platform-binary/)
    assert.ok(!pkg.files.some((f: string) => /go|testdata/.test(f)))
  })
})
