import { spawn } from 'node:child_process'
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  commit,
  createFixture,
  git,
  PIKKU,
  removeFixture,
  type Fixture,
} from './fixture.js'

type Run = { code: number | null; output: string }

const ci = (f: Fixture, ...args: string[]): Promise<Run> =>
  ciUntil(f, undefined, ...args)

/** Sends SIGTERM once the output contains `interruptAt`. */
const ciUntil = (
  f: Fixture,
  interruptAt: string | undefined,
  ...args: string[]
): Promise<Run> =>
  new Promise((resolve) => {
    const child = spawn(
      'node',
      [
        PIKKU,
        'ci',
        '--skipDeployChecks',
        '--worktreeDir',
        f.worktrees,
        ...args,
      ],
      { cwd: f.repo, stdio: ['ignore', 'pipe', 'pipe'] }
    )
    let output = ''
    let interrupted = false
    const collect = (chunk: Buffer) => {
      output += chunk
      if (interruptAt && !interrupted && output.includes(interruptAt)) {
        interrupted = true
        child.kill('SIGTERM')
      }
    }
    child.stdout.on('data', collect)
    child.stderr.on('data', collect)
    child.on('close', (code) => resolve({ code, output }))
  })

const expectPassed = (run: Run) => {
  assert.equal(run.code, 0, run.output.slice(-4000))
  assert.match(run.output, /pikku ci passed/)
  assert.doesNotMatch(run.output, /Unknown option/)
}

const expectFailed = (run: Run, reason: RegExp) => {
  assert.notEqual(run.code, 0, run.output.slice(-4000))
  assert.match(run.output, reason)
}

const expectClean = async (f: Fixture, status = '') => {
  assert.equal(await git(f.repo, 'status', '--porcelain'), status)
  const worktrees = await git(f.repo, 'worktree', 'list', '--porcelain')
  assert.equal(worktrees.match(/^worktree /gm)?.length, 1, worktrees)
  assert.deepEqual(readdirSync(f.worktrees), [])
}

const setTestScript = async (f: Fixture, script: string | undefined) => {
  const file = join(f.repo, 'package.json')
  const pkg = JSON.parse(readFileSync(file, 'utf8'))
  pkg.scripts = script === undefined ? {} : { test: script }
  writeFileSync(file, JSON.stringify(pkg, null, 2))
  await commit(f.repo, `test script: ${script}`)
}

describe('pikku ci', () => {
  let f: Fixture
  before(async () => {
    f = await createFixture()
  })
  after(() => removeFixture(f))

  test('runs in place and runs the tests', async () => {
    expectPassed(await ci(f))
    assert.ok(existsSync(join(f.repo, 'test-ran.marker')))
    await expectClean(f)
  })

  test('--deploy without -p is refused before anything runs', async () => {
    expectFailed(await ci(f, '--deploy'), /--deploy needs -p/)
    await expectClean(f)
  })

  test('-p refuses a dirty tree', async () => {
    writeFileSync(join(f.repo, 'untracked.txt'), 'x')
    expectFailed(
      await ci(f, '-p', 'standalone'),
      /builds the commit, not your working tree/
    )
    await expectClean(f, '?? untracked.txt\n')
    await git(f.repo, 'clean', '-fq', 'untracked.txt')
  })

  test('-p standalone plans in a worktree and copies the output back', async () => {
    expectPassed(await ci(f, '-p', 'standalone'))
    const deploy = join(f.repo, '.deploy')
    assert.ok(existsSync(join(deploy, 'audit.json')))
    assert.ok(
      existsSync(join(deploy, 'standalone', 'deployment-manifest.json'))
    )
    assert.ok(
      existsSync(
        join(deploy, 'standalone', 'db', 'sqlite', '0001-better-auth.sql')
      )
    )
    await expectClean(f)
  })

  test('--deploy applies the plan, and --keepWorktree keeps it', async () => {
    const run = await ci(f, '-p', 'standalone', '--deploy', '--keepWorktree')
    expectPassed(run)
    assert.match(run.output, /Deployment complete/)
    const [kept] = readdirSync(f.worktrees)
    assert.ok(kept, 'the worktree was kept')
    const worktree = join(f.worktrees, kept)
    assert.ok(
      existsSync(join(worktree, 'packages/functions/src/scaffold/auth')),
      'the scaffold is left in place'
    )
    assert.equal(await git(f.repo, 'status', '--porcelain'), '')
    await git(f.repo, 'worktree', 'remove', '--force', worktree)
    await expectClean(f)
  })

  test('a host module inside the project keeps the app lifecycle and is bundled from the worktree', async () => {
    const src = join(f.repo, 'packages', 'functions', 'src')
    writeFileSync(
      join(src, 'lifecycle.ts'),
      `import { pikkuServerLifecycle } from '#pikku/setup'
export const lifecycle = pikkuServerLifecycle({ beforeStart: async () => {} })
`
    )
    writeFileSync(
      join(src, 'host-services.ts'),
      `import { pikkuServerLifecycle } from '#pikku/setup'
export const createPlatformServices = async () => ({})
export const serverLifecycle = pikkuServerLifecycle({ beforeStart: async () => {} })
`
    )
    await commit(f.repo, 'a host module in the project')
    try {
      const hosted = await ci(
        f,
        '-p',
        'standalone',
        '--platformServices',
        './packages/functions/src/host-services.ts'
      )
      expectPassed(hosted)
      const standalone = join(f.repo, '.deploy', 'standalone')
      const unit = readdirSync(standalone)
        .map((name) => join(standalone, name))
        .find((dir) => existsSync(join(dir, 'entry.ts')))
      assert.ok(unit, 'no unit directory with an entry')
      const entry = readFileSync(join(unit, 'entry.ts'), 'utf8')
      assert.match(
        entry,
        /import \{ lifecycle as __pikkuLifecycle \} from '[^']*lifecycle\.js'/,
        "the app's own lifecycle was dropped"
      )
      const generated = readFileSync(
        join(unit, 'platform-services.gen.ts'),
        'utf8'
      )
      assert.match(generated, /host-services\.ts/)
      assert.ok(
        !generated.includes(join(f.repo, 'packages')),
        `the host module comes from the original checkout:\n${generated}`
      )
    } finally {
      await git(
        f.repo,
        'rm',
        '-q',
        'packages/functions/src/lifecycle.ts',
        'packages/functions/src/host-services.ts'
      )
      await commit(f.repo, 'remove the host module')
    }
    await expectClean(f)
  })

  test('--providerModules loads a provider from outside the repository without touching it', async () => {
    const host = mkdtempSync(join(tmpdir(), 'pikku-ci-provider-'))
    try {
      const marker = join(host, 'provider.marker')
      const module = join(host, 'provider.mjs')
      writeFileSync(
        module,
        `import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
export const createAdapter = async (options) => {
  writeFileSync(${JSON.stringify(marker)}, options.projectDir)
  const require = createRequire(join(options.projectDir, 'package.json'))
  const standalone = await import(pathToFileURL(require.resolve('@pikku/deploy-standalone')).href)
  return standalone.createAdapter(options)
}
`
      )
      const run = await ci(
        f,
        '-p',
        'standalone',
        '--providerModules',
        `standalone=${module}`
      )
      expectPassed(run)
      assert.ok(existsSync(marker), 'the provider module was never loaded')
      assert.ok(
        readFileSync(marker, 'utf8').startsWith(f.worktrees),
        'the provider was loaded for the worktree build'
      )
      assert.ok(
        existsSync(
          join(f.repo, '.deploy', 'standalone', 'deployment-manifest.json')
        )
      )
      await expectClean(f)
    } finally {
      rmSync(host, { recursive: true, force: true })
    }
  })

  test('--providerModules without -p is refused before anything runs', async () => {
    expectFailed(
      await ci(f, '--providerModules', 'standalone=/nowhere.mjs'),
      /--providerModules needs -p/
    )
    await expectClean(f)
  })

  test('--providerModules refuses an entry that is not <provider>=<module>', async () => {
    expectFailed(
      await ci(f, '-p', 'standalone', '--providerModules', 'standalone'),
      /must be <provider>=<package or path>/
    )
    await expectClean(f)
  })

  test('a failed step stops the run, exits non-zero and cleans up', async () => {
    await setTestScript(f, 'echo tail-marker && exit 3')
    const run = await ci(f, '-p', 'standalone')
    expectFailed(run, /pikku ci failed at test: exit 3\n\s+.*tail-marker/)
    assert.doesNotMatch(run.output, /\[plan\]/)
    await expectClean(f)
  })

  test('SIGTERM stops the running step and cleans up before exiting', async () => {
    await setTestScript(f, 'echo interrupt-marker && sleep 60')
    const started = Date.now()
    const run = await ciUntil(f, 'interrupt-marker', '-p', 'standalone')
    expectFailed(run, /interrupted by SIGTERM/)
    assert.ok(Date.now() - started < 50_000, 'the test step was killed')
    assert.doesNotMatch(run.output, /\[plan\]/)
    await expectClean(f)
  })

  test('a project with no test script fails unless --skipTests', async () => {
    await setTestScript(f, undefined)
    expectFailed(await ci(f), /no "test" script/)
    const run = await ci(f, '--skipTests', '--json')
    assert.equal(run.code, 0, run.output.slice(-4000))
    const events = run.output
      .split('\n')
      .filter((line) => line.startsWith('{'))
      .map((line) => JSON.parse(line))
      .filter((line) => line.message?.startsWith('workflow.'))
    const steps = (event: string) =>
      events
        .filter((line) => line.message === event)
        .map((line) => line.data.stepName)
    assert.ok(steps('workflow.step.succeeded').includes('Validate and audit'))
    const order = steps('workflow.step.running')
    assert.ok(
      order.includes('App build') &&
        order.includes('Validate and audit') &&
        order.indexOf('App build') < order.indexOf('Validate and audit'),
      'the app builds before validate, so its generated files exist when validate type-checks'
    )
    assert.ok(!steps('workflow.step.running').includes('Test'))
    assert.ok(
      events.some(
        (line) =>
          line.message === 'workflow.run.status' &&
          line.data.status === 'completed'
      ),
      'the run reports its outcome'
    )
    await expectClean(f)
  })
})
