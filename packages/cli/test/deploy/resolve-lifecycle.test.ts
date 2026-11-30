import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import {
  prepareUnitPlatformServices,
  resolveLifecycle,
} from '../../src/deploy/platform-services.js'

const state = (
  chosen: { file: string; variable: string } | undefined,
  all: Record<string, string[]>
) =>
  ({
    filesAndMethods: { serverLifecycleFactory: chosen },
    serverLifecycleFactories: new Map(
      Object.entries(all).map(([file, vars]) => [
        file,
        vars.map((variable) => ({ variable, type: null, typePath: null })),
      ])
    ),
  }) as never

describe('resolveLifecycle', () => {
  test("without host modules it is the inspector's choice", () => {
    assert.deepEqual(
      resolveLifecycle(
        '/p/.deploy/u',
        state(
          { file: '/p/src/lifecycle.ts', variable: 'lifecycle' },
          {
            '/p/src/lifecycle.ts': ['lifecycle'],
          }
        )
      ),
      { importPath: '../../src/lifecycle.js', variable: 'lifecycle' }
    )
  })

  test("a requested host module alone in the source is not taken for the app's", () => {
    assert.equal(
      resolveLifecycle(
        '/p/.deploy/u',
        state(
          { file: '/p/src/host.ts', variable: 'serverLifecycle' },
          {
            '/p/src/host.ts': ['serverLifecycle'],
          }
        ),
        ['/p/src/host.ts']
      ),
      undefined
    )
  })

  test("beside the app's own, the app's is chosen rather than none", () => {
    assert.deepEqual(
      resolveLifecycle(
        '/p/.deploy/u',
        state(undefined, {
          '/p/src/host.ts': ['serverLifecycle'],
          '/p/src/lifecycle.ts': ['lifecycle'],
        }),
        ['/p/src/host.ts']
      ),
      { importPath: '../../src/lifecycle.js', variable: 'lifecycle' }
    )
  })

  test('a host module outside the source changes nothing', () => {
    assert.deepEqual(
      resolveLifecycle(
        '/p/.deploy/u',
        state(
          { file: '/p/src/lifecycle.ts', variable: 'lifecycle' },
          {
            '/p/src/lifecycle.ts': ['lifecycle'],
          }
        ),
        ['/elsewhere/host.js']
      ),
      { importPath: '../../src/lifecycle.js', variable: 'lifecycle' }
    )
  })
})

describe('prepareUnitPlatformServices', () => {
  const unitDir = () => {
    const base = join(import.meta.dir, '..', '..', '.tmp')
    mkdirSync(base, { recursive: true })
    return mkdtempSync(join(base, 'prepare-unit-'))
  }
  // A provider that names an in-project host module by itself, with no flag.
  const provider = {
    name: 'self',
    platformServicesModule: () => '/p/src/host.ts',
  } as never
  const prepare = (
    dir: string,
    chosen: string | undefined,
    all: Record<string, string[]>
  ) => {
    const ctx = { unit: { name: 'api' }, unitDir: dir } as Record<string, any>
    return prepareUnitPlatformServices({
      provider,
      ctx: ctx as never,
      state: state(
        chosen
          ? { file: chosen, variable: Object.values(all)[0]![0]! }
          : undefined,
        all
      ),
      requiredServices: new Set(),
    }).then(() => ctx)
  }

  test("a provider-named host module the inspector picked is not taken for the app's lifecycle", async () => {
    const dir = unitDir()
    try {
      const ctx = await prepare(dir, '/p/src/host.ts', {
        '/p/src/host.ts': ['serverLifecycle'],
      })
      assert.equal(ctx.lifecycle, undefined, 'its hooks would run twice')
      assert.equal(
        ctx.platformServices?.importPath,
        './platform-services.gen.js'
      )
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test("beside it, the app's own lifecycle is kept", async () => {
    const dir = unitDir()
    try {
      const ctx = await prepare(dir, undefined, {
        '/p/src/host.ts': ['serverLifecycle'],
        '/p/src/lifecycle.ts': ['lifecycle'],
      })
      assert.equal(ctx.lifecycle?.variable, 'lifecycle')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('a provider naming the module by a path relative to the unit is matched by its file', async () => {
    const dir = unitDir()
    try {
      const ctx = { unit: { name: 'api' }, unitDir: dir } as Record<string, any>
      const hostFile = join(dir, '..', 'src', 'host.ts')
      await prepareUnitPlatformServices({
        provider: {
          name: 'self',
          platformServicesModule: () => '../src/host.ts',
        } as never,
        ctx: ctx as never,
        state: state(
          { file: hostFile, variable: 'serverLifecycle' },
          { [hostFile]: ['serverLifecycle'] }
        ),
        requiredServices: new Set(),
      })
      assert.equal(ctx.lifecycle, undefined, 'its hooks would run twice')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('resolveLifecycle with a relative host specifier', () => {
  test('resolves it against the unit, not the working directory', () => {
    assert.equal(
      resolveLifecycle(
        '/p/.deploy/u',
        state(
          { file: '/p/src/host.ts', variable: 'serverLifecycle' },
          { '/p/src/host.ts': ['serverLifecycle'] }
        ),
        ['../../src/host.ts']
      ),
      undefined
    )
  })

  test('a bare package specifier is left as it is', () => {
    assert.deepEqual(
      resolveLifecycle(
        '/p/.deploy/u',
        state(
          { file: '/p/src/lifecycle.ts', variable: 'lifecycle' },
          { '/p/src/lifecycle.ts': ['lifecycle'] }
        ),
        ['@host/platform']
      ),
      { importPath: '../../src/lifecycle.js', variable: 'lifecycle' }
    )
  })
})
