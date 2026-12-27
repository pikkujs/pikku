import { afterEach, beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { CheckProjects } from '../../../src/functions/validate/check-projects.js'
import { runValidate } from '../../../src/functions/validate/validate-registry.js'

let root: string

const write = async (path: string, text: string) => {
  await mkdir(dirname(join(root, path)), { recursive: true })
  await writeFile(join(root, path), text)
}

const meta = (file = 'src/own.check.ts') =>
  JSON.stringify({ own: { title: 'Checkout is called', file } })

/** What the project's own check, and running it, put in the report. */
const own = async (options = {}) => {
  const report = await runValidate(root, {
    skipTypecheck: true,
    ...options,
  })
  return {
    ran: report.ran.filter((r) => r.checkId === 'own'),
    findings: report.findings.filter((f) =>
      ['no-caller', 'check-failed'].includes(f.id)
    ),
  }
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'pikku-own-checks-'))
  await write('package.json', '{"name":"app"}')
  await write('pikku.config.json', '{}')
  await write('.pikku/check/pikku-checks-meta.gen.json', meta())
  await write(
    'src/own.check.ts',
    `export const own = {
      title: 'Checkout is called',
      func: async ({ meta }, { release }, { report }) => {
        if (meta.usersOf('checkout').length) return
        report[release ? 'error' : 'warn']('no-caller', {
          message: 'Nothing calls checkout', fix: 'Call it', path: 'src/a.ts',
        })
      },
    }`
  )
})

afterEach(() => rm(root, { recursive: true, force: true }))

describe("a project's own checks", () => {
  test('run with the rest and report where they point', async () => {
    const { ran, findings } = await own()
    assert.deepEqual(ran, [
      { checkId: 'own', subject: 'Checkout is called', target: '.' },
    ])
    assert.deepEqual(findings, [
      {
        id: 'no-caller',
        severity: 'warn',
        message: 'Nothing calls checkout',
        path: join(root, 'src/a.ts'),
        fixHint: 'Call it',
      },
    ])
  })

  const stopped = async () =>
    (await own()).findings
      .filter((f) => f.id === 'check-failed')
      .map((f) => f.message)

  test('fail the run when `pikku all` did not finish', async () => {
    await write('.pikku/pikku-all-incomplete', '')
    assert.deepEqual(await stopped(), ['The last `pikku all` did not finish'])
  })

  test('fail the run when one has been declared since the list', async () => {
    await write(
      'src/new.check.ts',
      `export const added = pikkuCheck({ title: 'New', func() {} })`
    )
    assert.deepEqual(await stopped(), [
      'The list of checks is out of date: added',
    ])
  })

  test('fail the run when an add-on has shipped one since the list', async () => {
    await write('node_modules/@x/pay/package.json', '{"name":"@x/pay"}')
    await write(
      'node_modules/@x/pay/dist/.pikku/addon/check/pikku-checks-meta.gen.json',
      JSON.stringify({ hook: { title: 'Heard', file: 'src/hook.check.ts' } })
    )
    await write(
      '.pikku/check/pikku-checks-addons.gen.json',
      JSON.stringify([['pay', { package: '@x/pay' }]])
    )
    assert.deepEqual(await stopped(), [
      'The list of checks is out of date: pay:hook',
    ])
  })

  test('are told when the run is for a release', async () => {
    const { findings } = await own({ strict: true })
    assert.equal(findings[0]?.severity, 'error')
  })

  test('see the generated meta', async () => {
    await write(
      '.pikku/function/pikku-functions-meta.gen.json',
      JSON.stringify({ buy: { pikkuFuncId: 'buy', invokes: ['checkout'] } })
    )
    assert.deepEqual((await own()).findings, [])
  })

  test('can be turned off by the problem they report', async () => {
    await write(
      'pikku.config.json',
      JSON.stringify({ validate: { rules: { 'no-caller': 'off' } } })
    )
    assert.deepEqual((await own()).findings, [])
  })

  test('fail the run when they cannot be loaded', async () => {
    await write('.pikku/check/pikku-checks-meta.gen.json', meta('src/gone.ts'))
    const { findings } = await own()
    assert.equal(findings.length, 1)
    assert.equal(findings[0]!.severity, 'error')
    assert.match(findings[0]!.message, /"Checkout is called" could not start/)
  })

  test('are found in the main package, where `pikku all` writes', async () => {
    await rm(join(root, '.pikku'), { recursive: true })
    await write('package.json', '{"name":"app","workspaces":["packages/*"]}')
    await write(
      'packages/functions/package.json',
      '{"name":"functions","version":"1.0.0"}'
    )
    await write('packages/functions/pikku.config.json', '{"main":true}')
    await write(
      'packages/functions/.pikku/check/pikku-checks-meta.gen.json',
      meta()
    )
    const { ran, findings } = await own()
    assert.equal(ran.length, 1)
    assert.deepEqual(
      findings.map((f) => f.id),
      ['no-caller']
    )
  })

  test('resolve a main package under a configured rootDir', async () => {
    await rm(join(root, '.pikku'), { recursive: true })
    await write('pikku.config.json', '{"rootDir":"backend"}')
    await write(
      'backend/package.json',
      '{"name":"backend","workspaces":["packages/*"]}'
    )
    await write(
      'backend/packages/functions/package.json',
      '{"name":"functions","version":"1.0.0"}'
    )
    await write('backend/packages/functions/pikku.config.json', '{"main":true}')
    await write(
      'backend/packages/functions/.pikku/check/pikku-checks-meta.gen.json',
      meta()
    )
    assert.deepEqual(
      (await own()).findings.map((f) => f.id),
      ['no-caller']
    )
  })

  test('fail when a declared check is invalid', async () => {
    await write(
      'src/bad.check.ts',
      'export default pikkuCheck({ title: "x", func() {} })'
    )
    assert.match((await stopped())[0]!, /bad.check.ts/)
  })

  test('reject a manifest replaced after planning', async () => {
    const projects = new CheckProjects()
    projects.declared(root)
    await write('.pikku/check/pikku-checks-meta.gen.json', '{}')
    assert.match((await projects.outOfDate(root))!, /changed during validation/)
  })

  for (const path of [
    'workflow/meta/a.gen.json',
    'workflow/meta',
    'scenarios/meta/a.gen.json',
  ]) {
    test(`fail on unreadable workflow metadata in ${path}`, async () => {
      await write('.pikku/' + path, '{')
      assert.match((await stopped())[0]!, /cannot be read/)
    })
  }

  test('load project services only in the isolated process', async () => {
    await write(
      'src/own.check.ts',
      `export const own = {
      title:'isolated',
      applies({config}) {return !!config},
      func({meta},_,{report}) {if(meta) report.info('read',{message:'yes',fix:''})}
    }`
    )
    const projects = new CheckProjects()
    projects.services = () => {
      throw new Error('Parent loaded services')
    }
    const check = await projects.loadCheck(
      root,
      'own',
      projects.declared(root).own!
    )
    assert.equal(await projects.applies(check, root), true)
    assert.equal((await projects.run(check, root))[0]?.id, 'read')
  })

  test('kill a blocked check and retain findings sent before it blocked', async () => {
    await write(
      'src/own.check.ts',
      `export const own = { title:'slow',async func(_, data, {report}){
      report.warn('seen',{message:'before',fix:''})
      await Promise.resolve()
      while(true){}
    }}`
    )
    const projects = new CheckProjects()
    const check = await projects.loadCheck(
      root,
      'own',
      projects.declared(root).own!,
      1000
    )
    const found = await projects.run(check, root)
    assert.deepEqual(
      found.map((f) => f.id),
      ['seen', 'check-failed']
    )
    assert.match(found[1]!.message, /took more than/)
  })

  test('cannot have a crash turned off', async () => {
    await write(
      'pikku.config.json',
      JSON.stringify({ validate: { rules: { 'check-failed': 'off' } } })
    )
    await write(
      'src/own.check.ts',
      `export const own = { title: 'x', func() { throw new Error('broke') } }`
    )
    assert.match((await own()).findings[0]!.message, /did not finish: broke/)
  })

  test('are read again when they changed', async () => {
    await own()
    await write(
      'src/own.check.ts',
      `export const own = { title: 'x', func() {} }`
    )
    assert.deepEqual((await own()).findings, [])
  })

  test('say which list cannot be read, and the rest still runs', async () => {
    await write('.pikku/check/pikku-checks-meta.gen.json', '{')
    const report = await runValidate(root, {
      skipTypecheck: true,
    })
    const failed = report.findings.filter((f) => f.id === 'check-failed')
    assert.equal(failed.length, 1)
    assert.match(failed[0]!.path, /pikku-checks-meta\.gen\.json$/)
    assert.ok(report.ran.length > 1)
  })

  test('are the only ones that fail when the meta cannot be read', async () => {
    await write('.pikku/function/pikku-functions-meta.gen.json', '{')
    const { findings } = await own()
    assert.equal(findings.length, 1)
    assert.match(findings[0]!.message, /run it again/)
  })

  test('are listed after codegen when it runs first', async () => {
    await rm(join(root, '.pikku'), { recursive: true })
    const target = join(root, '.pikku/check')
    await write(
      'pikku.mjs',
      `import { mkdirSync, writeFileSync } from 'node:fs'
       mkdirSync(${JSON.stringify(target)}, { recursive: true })
       writeFileSync(${JSON.stringify(join(target, 'pikku-checks-meta.gen.json'))}, ${JSON.stringify(meta())})`
    )
    const { ran, findings } = await own({
      verify: {
        codegen: true,
        pikkuCli: join(root, 'pikku.mjs'),
        rootDir: root,
      },
    })
    assert.equal(ran.length, 1)
    assert.deepEqual(
      findings.map((f) => f.id),
      ['no-caller']
    )
  })

  test('report the same paths from a relative root', async () => {
    const { relative } = await import('node:path')
    const report = await runValidate(relative(process.cwd(), root) + '/', {
      skipTypecheck: true,
    })
    const found = report.findings.find((f) => f.id === 'no-caller')
    assert.equal(found?.path, join(root, 'src/a.ts'))
  })

  test('look at each package when they say so', async () => {
    await write('packages/a/package.json', '{"name":"a"}')
    await write(
      'src/own.check.ts',
      `export const own = {
        title: 'x',
        scope: 'package',
        func({ files }, _data, { report }) {
          report.warn('no-caller', { message: files.root, fix: '' })
        },
      }`
    )
    assert.deepEqual(
      (await own()).findings.map((f) => f.path),
      [root, join(root, 'packages/a')]
    )
  })

  test('come from an add-on too, under the name it is wired as', async () => {
    const addon = 'node_modules/@x/pay'
    await write(`${addon}/package.json`, '{"name":"@x/pay","type":"module"}')
    await write(
      `${addon}/dist/src/hook.check.js`,
      `export const hookRoute = {
        title: 'Heard',
        func: (_services, { addon }, { report }) =>
          report.error('hook-missing', { message: addon.name, fix: '' }),
      }`
    )
    await write(
      '.pikku/check/pikku-checks-meta.gen.json',
      JSON.stringify({
        'stripe:hookRoute': {
          title: 'Heard',
          file: 'src/hook.check.ts',
          addon: {
            name: 'stripe',
            package: '@x/pay',
            dir: addon,
            built: 'dist/',
          },
        },
      })
    )
    const run = () => runValidate(root, { skipTypecheck: true })
    const report = await run()
    assert.ok(report.ran.some((r) => r.checkId === 'stripe:hook-route'))
    assert.deepEqual(
      report.findings
        .filter((f) => f.id === 'stripe:hook-missing')
        .map((f) => f.message),
      ['stripe']
    )

    await write(
      'pikku.config.json',
      JSON.stringify({ validate: { rules: { 'stripe:hook-missing': 'off' } } })
    )
    assert.ok(!(await run()).findings.some((f) => f.id.startsWith('stripe:')))
  })

  test('say once that they cannot be asked whether they apply', async () => {
    await write('packages/a/package.json', '{"name":"a"}')
    await write('packages/b/package.json', '{"name":"b"}')
    await write(
      'src/own.check.ts',
      `export const own = {
        title: 'x',
        scope: 'package',
        applies() { throw new Error('broke') },
        func() {},
      }`
    )
    const { findings } = await runValidate(root, { skipTypecheck: true })
    assert.equal(findings.filter((f) => f.id === 'check-failed').length, 1)
  })

  test("see a package's own meta, an add-on's included", async () => {
    await write('packages/a/package.json', '{"name":"a"}')
    await write('packages/a/pikku.config.json', '{"addon":{}}')
    await write(
      'packages/a/.pikku/addon/function/pikku-functions-meta.gen.json',
      '{"ping":{"pikkuFuncId":"ping"}}'
    )
    await write(
      'src/own.check.ts',
      `export const own = {
        title: 'x',
        scope: 'package',
        func({ meta }, _data, { report }) {
          if (meta.functions.ping) report.warn('no-caller', { message: '', fix: '' })
        },
      }`
    )
    assert.deepEqual(
      (await own()).findings.map((f) => f.path),
      [join(root, 'packages/a')]
    )
  })
})
