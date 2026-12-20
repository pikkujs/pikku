import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  findTimerUses,
  runTimerChecks,
} from '../../../src/functions/validate/timer-checks.js'

const write = async (root: string, rel: string, content: string) => {
  const file = join(root, rel)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, content)
}

const project = async (pikkuConfig = '{}\n') => {
  const root = await mkdtemp(join(tmpdir(), 'pikku-timers-'))
  await write(root, 'pikku.config.json', pikkuConfig)
  return root
}

const whats = (source: string) => findTimerUses(source).map((u) => u.what)

describe('findTimerUses', () => {
  test('flags each form of the two timers', () => {
    assert.deepEqual(whats(`setTimeout(() => {}, 10)`), ['setTimeout()'])
    assert.deepEqual(whats(`setInterval(tick, 10)`), ['setInterval()'])
    assert.deepEqual(whats(`globalThis.setTimeout(tick, 1)`), [
      'globalThis.setTimeout()',
    ])
    assert.deepEqual(whats(`window.setInterval(tick, 1)`), [
      'window.setInterval()',
    ])
    assert.deepEqual(whats(`globalThis?.setTimeout?.(tick, 1)`), [
      'globalThis.setTimeout()',
    ])
    assert.deepEqual(whats(`await new Promise((r) => setTimeout(r, 5))`), [
      'setTimeout()',
    ])
  })

  test('flags node:timers and timers/promises imports and requires', () => {
    assert.deepEqual(
      whats(`import { setTimeout as sleep } from 'node:timers/promises'`),
      [`import of 'node:timers/promises'`]
    )
    assert.deepEqual(whats(`import { setInterval } from "timers"`), [
      `import of 'timers'`,
    ])
    assert.deepEqual(whats(`import 'node:timers'`), [`import of 'node:timers'`])
    assert.deepEqual(whats(`const t = require('timers/promises')`), [
      `import of 'timers/promises'`,
    ])
    assert.deepEqual(whats(`const t = await import('node:timers')`), [
      `import of 'node:timers'`,
    ])
  })

  test('ignores mentions in comments, strings, templates and regexes', () => {
    assert.deepEqual(
      whats(
        [
          `// setTimeout(a, 1)`,
          `/* setInterval(a, 1) */`,
          `const a = 'setTimeout(x)'`,
          'const b = `setTimeout(x) ${1 + 1}`',
          `const c = /setTimeout\\(/.test(a)`,
          `const d = { setTimeout: 1 }`,
          `obj.setTimeout(5)`,
          `function setInterval() {}`,
        ].join('\n')
      ),
      []
    )
  })

  test('reads code inside a template hole', () => {
    assert.deepEqual(whats('const a = `x ${setTimeout(f, 1)} y`'), [
      'setTimeout()',
    ])
  })

  test('reports the line', () => {
    assert.equal(findTimerUses(`a()\n\nsetTimeout(b, 1)`)[0]!.line, 3)
  })

  test('a pikku-allow-timer comment with a reason keeps one awaited delay', () => {
    assert.deepEqual(
      whats(
        `// pikku-allow-timer: 200ms back-off inside the request\nsetTimeout(r, 200)\nsetTimeout(r, 1)`
      ),
      ['setTimeout()']
    )
    assert.deepEqual(
      whats(`setTimeout(r, 200) // pikku-allow-timer: short`),
      []
    )
  })

  test('the marker needs a reason and has to be a comment', () => {
    assert.deepEqual(whats(`// pikku-allow-timer\nsetTimeout(r, 1)`), [
      'setTimeout()',
    ])
    assert.deepEqual(whats(`// pikku-allow-timer:   \nsetTimeout(r, 1)`), [
      'setTimeout()',
    ])
    assert.deepEqual(
      whats(`const m = 'pikku-allow-timer: because'\nsetTimeout(r, 1)`),
      ['setTimeout()']
    )
  })

  test('a method named like a timer is a declaration, not a call', () => {
    const declarations = [
      `class A { setTimeout(ms: number) { return ms } }`,
      `class A { static setInterval(ms: number): void {} }`,
      `class A { private setTimeout(ms: number): void {} }`,
      `abstract class A { abstract setTimeout(ms: number): void }`,
      `class A { async setTimeout(ms: number) {} }`,
      `const o = { setTimeout(ms: number) { return ms } }`,
      `const o = { a: 1, setInterval(ms: number) { return ms } }`,
      `interface Clock { setTimeout(ms: number): void; setInterval(ms: number): void }`,
      `type Clock = { setTimeout(cb: () => void, ms: number): number }`,
    ]
    for (const source of declarations)
      assert.deepEqual(whats(source), [], source)
  })

  test('a call is still a call in member and statement position', () => {
    assert.deepEqual(whats(`a()\nsetTimeout(f, 1)`), ['setTimeout()'])
    assert.deepEqual(whats(`if (x) { setTimeout(f, 1) }`), ['setTimeout()'])
    assert.deepEqual(whats(`x ? setTimeout(f, 1) : y`), ['setTimeout()'])
    assert.deepEqual(whats(`const o = { a: setTimeout(f, 1) }`), [
      'setTimeout()',
    ])
  })

  test('a type-only import of node:timers loads nothing', () => {
    assert.deepEqual(
      whats(`import type { TimerOptions } from 'node:timers'`),
      []
    )
    assert.deepEqual(
      whats(`import type * as T from 'node:timers/promises'`),
      []
    )
    assert.deepEqual(whats(`import { setTimeout } from 'node:timers'`), [
      `import of 'node:timers'`,
    ])
  })
})

describe('server-target functions', () => {
  const server = [
    `export const poll = pikkuSessionlessFunc({`,
    `  deploy: 'server',`,
    `  func: async () => {`,
    `    setInterval(tick, 1000)`,
    `  },`,
    `})`,
  ].join('\n')
  const standard = server.replace(`  deploy: 'server',\n`, '')

  test('a timer in a deploy: server function is not flagged', () => {
    assert.deepEqual(whats(server), [])
    assert.deepEqual(
      whats(
        server.replace(`deploy: 'server',`, `deploy: "server", rpc: true,`)
      ),
      []
    )
  })

  test('the same timer in a default function is flagged', () => {
    assert.deepEqual(whats(standard), ['setInterval()'])
    assert.deepEqual(whats(server.replace(`'server'`, `'serverless'`)), [
      'setInterval()',
    ])
    assert.deepEqual(whats(server.replace(`'server'`, `'auto'`)), [
      'setInterval()',
    ])
  })

  test('a mixed file is judged function by function', () => {
    const uses = findTimerUses(`${server}\n${standard}\nsetTimeout(late, 1)`)
    assert.deepEqual(
      uses.map((u) => [u.line, u.what]),
      [
        [9, 'setInterval()'],
        [12, 'setTimeout()'],
      ]
    )
  })

  test('a node:timers import is let through beside a server function', () => {
    const imp = `import { setTimeout as sleep } from 'node:timers/promises'\n`
    assert.deepEqual(whats(imp + server), [])
    assert.deepEqual(whats(imp + standard), [
      `import of 'node:timers/promises'`,
      'setInterval()',
    ])
  })

  test('a timer in a helper outside the config is still flagged', () => {
    const helper = `const pause = () => setTimeout(f, 1)\n${server.replace('setInterval(tick, 1000)', 'pause()')}`
    assert.deepEqual(whats(helper), ['setTimeout()'])
  })

  test('a plain object with deploy: server is not a function config', () => {
    assert.deepEqual(
      whats(`const plan = { deploy: 'server', run: () => setTimeout(f, 1) }`),
      ['setTimeout()']
    )
    assert.deepEqual(
      whats(`const cfg = { deploy: 'server' }; setTimeout(x, 1)`),
      ['setTimeout()']
    )
  })

  test('a plain object does not let a node:timers import through', () => {
    assert.deepEqual(
      whats(
        `import { setTimeout as sleep } from 'node:timers/promises'\nconst plan = { deploy: 'server' }`
      ),
      [`import of 'node:timers/promises'`]
    )
  })

  test('the exemption ends at the closing brace and starts at the opening one', () => {
    const open = `pikkuFunc({ deploy: 'server', func: async () => {`
    assert.deepEqual(whats(`${open} setTimeout(a, 1) } }); setTimeout(b, 1)`), [
      'setTimeout()',
    ])
    assert.deepEqual(whats(`setTimeout(b, 1); ${open} setTimeout(a, 1) } })`), [
      'setTimeout()',
    ])
  })

  test('two functions on one line are judged separately', () => {
    const line = `export const a = pikkuFunc({ deploy: 'server', func: async () => { setTimeout(a, 1) } }); export const b = pikkuFunc({ func: async () => { setTimeout(b, 1) } })`
    assert.deepEqual(whats(line), ['setTimeout()'])
  })

  test('the check clears a server function and flags the rest of the project', async () => {
    const root = await project()
    await write(root, 'src/poll.function.ts', server + '\n')
    await write(root, 'src/other.function.ts', standard + '\n')
    const findings = await runTimerChecks(root)
    assert.equal(findings.length, 1)
    assert.match(findings[0]!.message, /src\/other\.function\.ts:3/)
    assert.match(findings[0]!.fixHint, /deploy: 'server'/)
  })
})

describe('worker timer checks', () => {
  test('flags a function, with PKU731 at error severity', async () => {
    const root = await project()
    await write(
      root,
      'src/a.function.ts',
      `export const a = async () => { setTimeout(() => {}, 5) }\n`
    )
    const findings = await runTimerChecks(root)
    assert.equal(findings.length, 1)
    assert.equal(findings[0]!.id, 'worker-timers')
    assert.equal(findings[0]!.code, 'PKU731')
    assert.equal(findings[0]!.severity, 'error')
    assert.match(
      findings[0]!.message,
      /src\/a\.function\.ts:1 uses setTimeout\(\)/
    )
    assert.match(findings[0]!.message, /stops after the event that woke it/)
    assert.match(findings[0]!.fixHint, /queue/)
    assert.match(findings[0]!.fixHint, /scheduled task/)
    assert.match(findings[0]!.fixHint, /workflow sleep/)
    assert.match(findings[0]!.fixHint, /"timers": "off"/)
  })

  test('flags a service, a wiring and a lifecycle file', async () => {
    const root = await project()
    await write(root, 'src/services.ts', `setInterval(poll, 1000)\n`)
    await write(root, 'src/http.wiring.ts', `globalThis.setTimeout(f, 1)\n`)
    await write(
      root,
      'src/lifecycle.ts',
      `import { setTimeout } from 'node:timers/promises'\n`
    )
    const findings = await runTimerChecks(root)
    assert.equal(findings.length, 3)
  })

  test('ignores node_modules, generated, dot directories, declaration files and .tsx', async () => {
    const root = await project()
    const timer = `setTimeout(f, 1)\n`
    await write(root, 'node_modules/dep/index.ts', timer)
    await write(root, '.pikku/function/pikku-functions.gen.ts', timer)
    await write(root, 'src/api.gen.ts', timer)
    await write(root, 'src/types.d.ts', timer)
    await write(root, 'dist/out.ts', timer)
    await write(root, 'src/Widget.tsx', timer)
    assert.deepEqual(await runTimerChecks(root), [])
  })

  test('ignores test files and test directories', async () => {
    const root = await project()
    const timer = `setTimeout(f, 1)\n`
    await write(root, 'src/a.test.ts', timer)
    await write(root, 'src/a.spec.ts', timer)
    await write(root, 'test/helper.ts', timer)
    await write(root, 'src/__tests__/helper.ts', timer)
    assert.deepEqual(await runTimerChecks(root), [])
  })

  test('reads what the inspector reads: ignoreFiles decides, and a frontend does not exempt anything', async () => {
    const root = await project(
      JSON.stringify({
        ignoreFiles: ['**/node_modules/**', '**/harness/**'],
        frontends: { web: { cwd: '.' }, ssr: { cwd: 'web' } },
      })
    )
    const timer = `setTimeout(f, 1)\n`
    await write(root, 'harness/test-run.ts', timer)
    await write(root, 'src/server.ts', timer)
    await write(root, 'start.ts', timer)
    await write(root, 'web/src/loader.ts', timer)
    await write(root, 'src/a.test.ts', timer)
    const found = (await runTimerChecks(root)).map(
      (f) => f.message.split(':')[0]
    )
    assert.deepEqual(found.sort(), [
      'src/server.ts',
      'start.ts',
      'web/src/loader.ts',
    ])
  })

  test('lint.timers "off" drops every finding', async () => {
    const root = await project(JSON.stringify({ lint: { timers: 'off' } }))
    await write(root, 'src/a.ts', `setTimeout(f, 1)\n`)
    assert.deepEqual(await runTimerChecks(root), [])
  })

  test('lint.timers "warn" reports at warn severity', async () => {
    const root = await project(JSON.stringify({ lint: { timers: 'warn' } }))
    await write(root, 'src/a.ts', `setTimeout(f, 1)\n`)
    const findings = await runTimerChecks(root)
    assert.equal(findings.length, 1)
    assert.equal(findings[0]!.severity, 'warn')
  })

  test('an unrecognised level leaves the default of error', async () => {
    const root = await project(JSON.stringify({ lint: { timers: 'nope' } }))
    await write(root, 'src/a.ts', `setTimeout(f, 1)\n`)
    assert.equal((await runTimerChecks(root))[0]!.severity, 'error')
  })

  test('a main package reads lint.timers from the root config', async () => {
    const root = await mkdtemp(join(tmpdir(), 'pikku-timers-'))
    await write(
      root,
      'package.json',
      JSON.stringify({ name: 'r', workspaces: ['packages/*'] })
    )
    await write(
      root,
      'pikku.config.json',
      JSON.stringify({ lint: { timers: 'off' } })
    )
    await write(root, 'packages/fns/package.json', '{"name":"fns"}')
    await write(root, 'packages/fns/pikku.config.json', '{"main":true}')
    await write(root, 'packages/fns/src/a.ts', `setTimeout(f, 1)\n`)
    assert.deepEqual(await runTimerChecks(join(root, 'packages/fns')), [])
  })
})
