import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import ts from 'typescript'
import { serializeFetchWrapper } from '../../../../src/functions/wirings/http/serialize-fetch-wrapper.js'

const load = (
  env: { DEV?: boolean } | undefined,
  windowName?: string,
  mock = true
) => {
  const js = ts.transpileModule(serializeFetchWrapper('./map.js', mock), {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
    },
  }).outputText
  const body = js
    .replace(/^import .*$/gm, '')
    .replace(/import\.meta/g, '__meta')
    .replace(/export /g, '')
  class CorePikkuFetch {
    headers: Record<string, string> = {}
    constructor(_options?: unknown) {}
    setHeader(name: string, value: string | null) {
      if (value === null) delete this.headers[name]
      else this.headers[name] = value
    }
  }
  const saved = (globalThis as any).window
  ;(globalThis as any).window =
    windowName === undefined ? undefined : { name: windowName }
  try {
    const { PikkuFetch } = new Function(
      'CorePikkuFetch',
      '__meta',
      `${body}; return { PikkuFetch }`
    )(CorePikkuFetch, { env }) as { PikkuFetch: new () => CorePikkuFetch }
    return new PikkuFetch().headers
  } finally {
    ;(globalThis as any).window = saved
  }
}

describe('generated PikkuFetch frame header', () => {
  test('a dev build in a named window sends x-pikku-frame', () => {
    assert.deepEqual(load({ DEV: true }, 'view-7'), {
      'x-pikku-frame': 'view-7',
    })
  })
  test('an empty window name sends nothing', () => {
    assert.deepEqual(load({ DEV: true }, ''), {})
  })
  test('no window (node) sends nothing', () => {
    assert.deepEqual(load({ DEV: true }), {})
  })
  test('a production build sends nothing, even in a named window', () => {
    assert.deepEqual(load({ DEV: false }, 'view-7'), {})
    assert.deepEqual(load(undefined, 'view-7'), {})
  })

  test('a name the dev server would refuse is never sent and never throws', () => {
    for (const name of [
      'view\n7',
      'vié-7',
      '{"a":1}',
      'a'.repeat(65),
      'view 7',
    ])
      assert.deepEqual(load({ DEV: true }, name), {}, JSON.stringify(name))
    assert.deepEqual(load({ DEV: true }, 'a'.repeat(64)), {
      'x-pikku-frame': 'a'.repeat(64),
    })
    assert.deepEqual(load({ DEV: true }, 'view_7.a:b-c'), {
      'x-pikku-frame': 'view_7.a:b-c',
    })
  })

  test('a project with scaffold.mock: false gets no header code at all', () => {
    assert.doesNotMatch(serializeFetchWrapper('./map.js'), /x-pikku-frame/)
    assert.deepEqual(load({ DEV: true }, 'view-7', false), {})
  })
})
