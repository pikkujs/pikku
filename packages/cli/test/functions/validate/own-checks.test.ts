import { afterEach, beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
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
  const report = await runValidate(root, { skipTypecheck: true, ...options })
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
})
