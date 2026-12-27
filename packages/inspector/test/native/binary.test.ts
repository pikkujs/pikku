import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  InspectorBinaryNotFoundError,
  getInspectorBinary,
  locateBinary,
  setInspectorBinary,
  type EngineBinarySpec,
} from '../../src/native/binary.js'

const spec = (packageDir: string): EngineBinarySpec => ({
  packageName: '@pikku/inspector-fake',
  packageDir,
  executable: 'pikku-inspect-fake',
  binEnv: 'PIKKU_INSPECTOR_FAKE_BIN',
  platforms: ['linux-x64', 'darwin-arm64'],
  buildHint: '`make` in nowhere',
})

const fresh = () => mkdtempSync(join(tmpdir(), 'pikku-locate-binary-'))

describe('locateBinary', () => {
  test('the environment variable wins over a prebuilt binary', () => {
    const dir = fresh()
    mkdirSync(join(dir, 'prebuilt/linux-x64'), { recursive: true })
    writeFileSync(join(dir, 'prebuilt/linux-x64/pikku-inspect-fake'), '')
    const override = join(dir, 'override')
    writeFileSync(override, '')
    assert.equal(
      locateBinary(
        spec(dir),
        { PIKKU_INSPECTOR_FAKE_BIN: override },
        {
          platform: 'linux',
          arch: 'x64',
        }
      ),
      override
    )
  })

  test('a variable that points nowhere is an error, not a fallback', () => {
    assert.throws(
      () =>
        locateBinary(spec(fresh()), { PIKKU_INSPECTOR_FAKE_BIN: '/opt/nope' }),
      (e: Error) =>
        e instanceof InspectorBinaryNotFoundError &&
        e.message.includes('PIKKU_INSPECTOR_FAKE_BIN')
    )
  })

  test('picks the prebuilt binary, then bin/, then one beside the executable', () => {
    const dir = fresh()
    const options = {
      platform: 'linux',
      arch: 'x64',
      execPath: join(dir, 'x/pikku'),
    }
    mkdirSync(join(dir, 'x'))
    writeFileSync(join(dir, 'x/pikku-inspect-fake'), '')
    assert.equal(
      locateBinary(spec(dir), {}, options),
      join(dir, 'x/pikku-inspect-fake')
    )
    mkdirSync(join(dir, 'bin'))
    writeFileSync(join(dir, 'bin/pikku-inspect-fake'), '')
    assert.equal(
      locateBinary(spec(dir), {}, options),
      join(dir, 'bin/pikku-inspect-fake')
    )
    mkdirSync(join(dir, 'prebuilt/linux-x64'), { recursive: true })
    writeFileSync(join(dir, 'prebuilt/linux-x64/pikku-inspect-fake'), '')
    assert.equal(
      locateBinary(spec(dir), {}, options),
      join(dir, 'prebuilt/linux-x64/pikku-inspect-fake')
    )
  })

  test('looks for .exe on Windows and names the package when it is missing', () => {
    const dir = fresh()
    assert.throws(
      () =>
        locateBinary(
          spec(dir),
          {},
          { platform: 'darwin', arch: 'arm64', execPath: join(dir, 'p') }
        ),
      (e: Error) =>
        e.message.includes(
          '@pikku/inspector-fake is missing prebuilt/darwin-arm64'
        ) && e.message.includes('PIKKU_INSPECTOR_FAKE_BIN')
    )
    assert.throws(
      () =>
        locateBinary(
          spec(dir),
          {},
          { platform: 'win32', arch: 'x64', execPath: join(dir, 'p') }
        ),
      (e: Error) =>
        e.message.includes('no prebuilt binary for win32-x64') &&
        e.message.includes('`make` in nowhere')
    )
    mkdirSync(join(dir, 'prebuilt/win32-x64'), { recursive: true })
    writeFileSync(join(dir, 'prebuilt/win32-x64/pikku-inspect-fake.exe'), '')
    assert.ok(
      locateBinary(spec(dir), {}, { platform: 'win32', arch: 'x64' }).endsWith(
        '.exe'
      )
    )
  })
})

describe('setInspectorBinary', () => {
  test('is the only way a binary gets chosen', () => {
    setInspectorBinary(undefined)
    assert.throws(() => getInspectorBinary(), InspectorBinaryNotFoundError)
    setInspectorBinary('/some/binary')
    assert.equal(getInspectorBinary(), '/some/binary')
    setInspectorBinary(undefined)
  })
})

describe('setInspectorBinary with a function', () => {
  test('looks for the binary only when one is needed', () => {
    let calls = 0
    setInspectorBinary(() => {
      calls++
      return '/found'
    })
    assert.equal(calls, 0)
    assert.equal(getInspectorBinary(), '/found')
    assert.equal(calls, 1)
    setInspectorBinary(undefined)
  })
})
