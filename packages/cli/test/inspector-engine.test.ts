import { strict as assert } from 'node:assert'
import { afterEach, describe, test } from 'node:test'
import {
  getInspectorBinary,
  hasInspectorBinary,
  InspectorBinaryNotFoundError,
  setInspectorBinary,
} from '@pikku/inspector/native'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { useNativeInspector } from './native-inspector.js'
import {
  DEFAULT_ENGINE,
  ensureInspectorEngine,
  loadInspectorPackage,
  resolveInspectorEngine,
  selectInspectorEngine,
} from '../src/inspector-engine.js'

describe('inspector engine selection', () => {
  const saved = process.env.PIKKU_INSPECTOR
  afterEach(() => {
    if (saved === undefined) delete process.env.PIKKU_INSPECTOR
    else process.env.PIKKU_INSPECTOR = saved
  })

  test('falls back to the CLI default, Rust', () => {
    assert.equal(DEFAULT_ENGINE, 'rs')
    assert.equal(resolveInspectorEngine({ env: {} }), 'rs')
  })

  describe('missing prebuilt Rust binary', () => {
    const missing = new InspectorBinaryNotFoundError('missing Rust binary')
    const importers = {
      rs: async () => ({
        binaryPath: () => {
          throw missing
        },
      }),
      go: async () => ({ binaryPath: () => '/go' }),
    }

    afterEach(() => useNativeInspector())

    test('only an implicit default switches to Go', async () => {
      assert.equal(await selectInspectorEngine({ env: {} }, importers), 'go')
      assert.equal(getInspectorBinary(), '/go')
    })

    for (const selection of [
      { flag: 'rs', env: {} },
      { config: 'rs', env: {} },
      { env: { PIKKU_INSPECTOR: 'rs' } },
      { env: { PIKKU_INSPECTOR_RS_BIN: '/missing' } },
    ]) {
      test(`respects ${JSON.stringify(selection)}`, async () => {
        assert.equal(await selectInspectorEngine(selection, importers), 'rs')
        assert.throws(getInspectorBinary, missing)
      })
    }

    test('propagates unexpected Rust errors', async () => {
      const error = new Error('access denied')
      await assert.rejects(
        selectInspectorEngine(
          { env: {} },
          {
            ...importers,
            rs: async () => ({
              binaryPath: () => {
                throw error
              },
            }),
          }
        ),
        error
      )
    })
  })

  for (const engine of ['go', 'rs'] as const) {
    const other = engine === 'go' ? 'rs' : 'go'
    test(`the config key selects ${engine}`, () => {
      assert.equal(resolveInspectorEngine({ config: engine, env: {} }), engine)
    })
    test(`--inspector ${engine} beats PIKKU_INSPECTOR and the config key`, () => {
      assert.equal(
        resolveInspectorEngine({
          flag: engine,
          config: other,
          env: { PIKKU_INSPECTOR: other },
        }),
        engine
      )
    })
    test(`PIKKU_INSPECTOR=${engine} beats the config key`, () => {
      assert.equal(
        resolveInspectorEngine({
          config: other,
          env: { PIKKU_INSPECTOR: engine },
        }),
        engine
      )
    })
  }

  test('selecting loads that engine and tells the inspector package how to find its binary, and --inspector reaches children', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pikku-engine-bins-'))
    const go = join(dir, 'go')
    const rs = join(dir, 'rs')
    writeFileSync(go, '')
    writeFileSync(rs, '')
    const saved = { ...process.env }
    process.env.PIKKU_INSPECTOR_GO_BIN = go
    process.env.PIKKU_INSPECTOR_RS_BIN = rs
    try {
      delete process.env.PIKKU_INSPECTOR
      await selectInspectorEngine({ flag: 'go' })
      assert.equal(getInspectorBinary(), go)
      assert.equal(process.env.PIKKU_INSPECTOR, 'go')
      delete process.env.PIKKU_INSPECTOR
      await selectInspectorEngine({ env: {} })
      assert.equal(getInspectorBinary(), rs)
    } finally {
      process.env = saved
      await useNativeInspector()
    }
  })

  test('ensuring an engine selects one only when none is', async () => {
    setInspectorBinary('/already/chosen')
    try {
      await ensureInspectorEngine()
      assert.equal(getInspectorBinary(), '/already/chosen')
      setInspectorBinary(undefined)
      await ensureInspectorEngine()
      assert.equal(hasInspectorBinary(), true)
    } finally {
      await useNativeInspector()
    }
  })

  test('imports only the chosen engine, and names the package to install when it is missing', async () => {
    const loaded: string[] = []
    const importers = {
      go: async () => {
        loaded.push('go')
        return { binaryPath: () => '/go' }
      },
      rs: async () => {
        loaded.push('rs')
        const error: any = new Error(
          "Cannot find package '@pikku/inspector-rs' imported from /x"
        )
        error.code = 'ERR_MODULE_NOT_FOUND'
        throw error
      },
    }
    assert.equal((await loadInspectorPackage('go', importers))(), '/go')
    assert.deepEqual(loaded, ['go'])
    await assert.rejects(
      loadInspectorPackage('rs', importers),
      /@pikku\/inspector-rs, which is not installed/
    )
    assert.deepEqual(loaded, ['go', 'rs'])
  })

  test('refuses an unknown engine, naming where it came from', () => {
    assert.throws(
      () => resolveInspectorEngine({ flag: 'ts' }),
      /--inspector is "ts"; expected one of go, rs/
    )
    assert.throws(
      () => resolveInspectorEngine({ config: 'tsgo', env: {} }),
      /"inspector" in pikku.config.json is "tsgo"/
    )
    assert.throws(
      () => resolveInspectorEngine({ env: { PIKKU_INSPECTOR: 'ts' } }),
      /PIKKU_INSPECTOR is "ts"/
    )
  })
})
