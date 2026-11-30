import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveLifecycle } from '../../src/deploy/build-pipeline.js'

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
