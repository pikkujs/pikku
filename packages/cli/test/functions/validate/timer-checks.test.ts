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

  test('a pikku-allow-timer comment keeps one awaited delay', () => {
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

  test('ignores node_modules, generated, dot directories and declaration files', async () => {
    const root = await project()
    const timer = `setTimeout(f, 1)\n`
    await write(root, 'node_modules/dep/index.ts', timer)
    await write(root, '.pikku/function/pikku-functions.gen.ts', timer)
    await write(root, 'src/api.gen.ts', timer)
    await write(root, 'src/types.d.ts', timer)
    await write(root, 'dist/out.ts', timer)
    assert.deepEqual(await runTimerChecks(root), [])
  })

  test('ignores test files and test directories', async () => {
    const root = await project()
    const timer = `setTimeout(f, 1)\n`
    await write(root, 'src/a.test.ts', timer)
    await write(root, 'src/a.spec.ts', timer)
    await write(root, 'test/helper.ts', timer)
    await write(root, 'src/__tests__/helper.ts', timer)
    await write(root, 'e2e/run.ts', timer)
    assert.deepEqual(await runTimerChecks(root), [])
  })

  test('ignores code that never runs in a Worker', async () => {
    const root = await project(
      JSON.stringify({ frontends: { web: { cwd: 'web' } } })
    )
    const timer = `setTimeout(f, 1)\n`
    await write(root, 'src/Widget.tsx', timer)
    await write(root, 'web/src/debounce.ts', timer)
    await write(root, 'start.ts', timer)
    await write(root, 'server.ts', timer)
    await write(root, 'bin/cli.ts', timer)
    await write(root, 'scripts/seed.ts', timer)
    assert.deepEqual(await runTimerChecks(root), [])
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
