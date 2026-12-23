import { describe, test, before, beforeEach, after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { envWithoutInheritedRepo } from '../../../src/utils/git.js'
import {
  pikkuReleaseInit,
  pikkuReleasePrepare,
} from '../../../src/functions/commands/release.js'

let template: string
let root: string
let app: string
let remote: string

// Under a git hook (`git push` from a worktree) GIT_DIR outranks `cwd`: without
// dropping it, the fixture below configures, commits and adds remotes in the
// repository running the tests instead of the temp one.
const sh = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf-8',
    env: envWithoutInheritedRepo(),
  }).trim()

const services = () => ({
  config: { rootDir: app, outDir: '.pikku' },
  logger: { warn: () => {}, info: () => {}, debug: () => {} },
})

const run = (fn: unknown, input: unknown = {}) =>
  (fn as { func: Function }).func(services(), input)

const commitOnStaging = (message: string) => {
  writeFileSync(join(app, 'work.txt'), `${message}\n`, { flag: 'a' })
  sh(app, 'add', 'work.txt')
  sh(app, 'commit', '-q', '-m', message)
  sh(app, 'push', '-q', 'origin', 'HEAD:refs/heads/staging')
}

const checkoutStaging = () => {
  sh(app, 'fetch', '-q', 'origin')
  sh(app, 'checkout', '-q', '--detach', 'origin/staging')
}

const ship = async (input: unknown = {}) => {
  const prepared = await run(pikkuReleasePrepare, input)
  sh(app, 'add', '--', ...prepared.files)
  sh(app, 'commit', '-q', '-m', `release: v${prepared.version}`)
  sh(
    app,
    'push',
    '-q',
    'origin',
    'HEAD:refs/heads/staging',
    'HEAD:refs/heads/main'
  )
  checkoutStaging()
  return prepared
}

const version = () =>
  JSON.parse(readFileSync(join(app, 'package.json'), 'utf-8')).version

// Built once and copied per test (#2108): the origin URL is relative, so each
// copy pushes to its own remote, and with auto-maintenance off no detached git
// is still writing the template while it is copied.
before(async () => {
  template = mkdtempSync(join(tmpdir(), 'pikku-release-template-'))
  app = join(template, 'app')
  sh(template, 'init', '-q', '--bare', 'remote.git')
  sh(join(template, 'remote.git'), 'config', 'maintenance.auto', 'false')
  sh(template, 'init', '-q', '-b', 'staging', app)
  sh(app, 'config', 'user.email', 'dev@example.com')
  sh(app, 'config', 'user.name', 'dev')
  sh(app, 'config', 'maintenance.auto', 'false')
  sh(app, 'remote', 'add', 'origin', '../remote.git')
  writeFileSync(
    join(app, 'package.json'),
    '{\n  "name": "app",\n  "version": "0.1.0"\n}\n'
  )
  writeFileSync(join(app, '.gitignore'), '.pikku\n')
  await run(pikkuReleaseInit)
  sh(app, 'add', '.')
  sh(app, 'commit', '-q', '-m', 'init')
  sh(app, 'push', '-q', 'origin', 'HEAD:refs/heads/staging')
})

after(() => rmSync(template, { recursive: true, force: true }))

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'pikku-release-'))
  cpSync(template, root, { recursive: true })
  remote = join(root, 'remote.git')
  app = join(root, 'app')
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('pikku release', () => {
  test('prepare writes the release and commits and pushes nothing', async () => {
    const head = sh(app, 'rev-parse', 'HEAD')
    const prepared = await run(pikkuReleasePrepare)
    assert.equal(prepared.status, 'prepared')
    assert.equal(prepared.version, '0.1.1')
    assert.equal(prepared.trunkSha, head)
    assert.deepEqual(prepared.files, [
      'package.json',
      'CHANGELOG.md',
      'pikku.surface.json',
    ])
    assert.equal(version(), '0.1.1')
    assert.match(
      readFileSync(join(app, 'CHANGELOG.md'), 'utf-8'),
      /## 0\.1\.1 /
    )
    assert.equal(sh(app, 'rev-parse', 'HEAD'), head)
    assert.equal(sh(app, 'ls-remote', 'origin', 'refs/heads/main'), '')
    assert.equal(sh(app, 'ls-remote', 'origin', 'refs/heads/release/next'), '')
  })

  test('reports nothing to release once trunk is live', async () => {
    await ship()
    assert.equal((await run(pikkuReleasePrepare)).status, 'nothing')
  })

  test('a Release trailer does not change the bump', async () => {
    await ship()
    commitOnStaging('new report\n\nRelease: major')
    const prepared = await run(pikkuReleasePrepare)
    assert.equal(prepared.previousVersion, '0.1.1')
    assert.equal(prepared.version, '0.1.2')
  })

  test('prepare refuses while production has commits trunk lacks', async () => {
    await ship()
    sh(app, 'checkout', '-q', '--detach', 'origin/main')
    writeFileSync(join(app, 'hotfix.txt'), 'fix\n')
    sh(app, 'add', 'hotfix.txt')
    sh(app, 'commit', '-q', '-m', 'hotfix')
    sh(app, 'push', '-q', 'origin', 'HEAD:refs/heads/main')
    checkoutStaging()
    commitOnStaging('more work')
    await assert.rejects(run(pikkuReleasePrepare), /Merge main into staging/)
  })

  test('go-live releases 1.0.0 even with nothing new, then refuses', async () => {
    await ship()
    const prepared = await ship({ goLive: true })
    assert.equal(prepared.version, '1.0.0')
    commitOnStaging('after launch')
    await assert.rejects(
      run(pikkuReleasePrepare, { goLive: true }),
      /Already live/
    )
  })

  test('files are named from the repo root when the app is in a subdirectory', async () => {
    const nested = join(root, 'mono')
    sh(root, 'clone', '-q', '-b', 'staging', remote, nested)
    sh(nested, 'config', 'user.email', 'dev@example.com')
    sh(nested, 'config', 'user.name', 'dev')
    mkdirSync(join(nested, 'apps', 'api'), { recursive: true })
    for (const file of ['package.json', 'CHANGELOG.md', 'pikku.surface.json']) {
      writeFileSync(
        join(nested, 'apps', 'api', file),
        readFileSync(join(app, file), 'utf-8')
      )
    }
    sh(nested, 'add', '.')
    sh(nested, 'commit', '-q', '-m', 'move app')
    sh(nested, 'push', '-q', 'origin', 'HEAD:refs/heads/staging')
    app = join(nested, 'apps', 'api')
    const prepared = await run(pikkuReleasePrepare)
    assert.deepEqual(prepared.files, [
      'apps/api/package.json',
      'apps/api/CHANGELOG.md',
      'apps/api/pikku.surface.json',
    ])
  })

  test('a legacy surface.pikku.json baseline is migrated to pikku.surface.json', async () => {
    sh(app, 'mv', 'pikku.surface.json', 'surface.pikku.json')
    sh(app, 'commit', '-q', '-m', 'legacy baseline')
    sh(app, 'push', '-q', 'origin', 'HEAD:refs/heads/staging')
    const prepared = await run(pikkuReleasePrepare)
    assert.deepEqual(prepared.files, [
      'package.json',
      'CHANGELOG.md',
      'pikku.surface.json',
      'surface.pikku.json',
    ])
    assert.ok(existsSync(join(app, 'pikku.surface.json')))
    assert.ok(!existsSync(join(app, 'surface.pikku.json')))
  })

  test('init treats a legacy baseline as present', async () => {
    sh(app, 'mv', 'pikku.surface.json', 'surface.pikku.json')
    const result = await run(pikkuReleaseInit)
    assert.ok(result.skipped.includes('surface.pikku.json'))
    assert.ok(!existsSync(join(app, 'pikku.surface.json')))
  })

  test('dry runs write nothing', async () => {
    const prepared = await run(pikkuReleasePrepare, { dryRun: true })
    assert.equal(prepared.status, 'dry-run')
    assert.equal(version(), '0.1.0')
    assert.equal(sh(app, 'status', '--porcelain'), '')
  })

  describe('--local', () => {
    const local = (input: object = {}) =>
      run(pikkuReleasePrepare, { local: true, ...input })
    const commit = (message: string) => {
      writeFileSync(join(app, 'work.txt'), `${message}\n`, { flag: 'a' })
      sh(app, 'add', 'work.txt')
      sh(app, 'commit', '-q', '-m', message)
    }

    test('releases from the current branch, with no remote and no trunk', async () => {
      sh(app, 'remote', 'remove', 'origin')
      sh(app, 'checkout', '-q', '-b', 'develop')
      commit('feat: pickup times')
      const prepared = await local()
      assert.equal(prepared.status, 'prepared')
      assert.equal(prepared.trunk, 'develop')
      assert.equal(prepared.version, '0.1.1')
      assert.deepEqual(
        prepared.notes.map((n: { kind: string; text: string }) => [
          n.kind,
          n.text,
        ]),
        [['new', 'Pickup times']]
      )
    })

    test('counts from the last release committed on the branch', async () => {
      sh(app, 'remote', 'remove', 'origin')
      const first = await local()
      sh(app, 'add', '--', ...first.files)
      sh(app, 'commit', '-q', '-m', `release: v${first.version}`)
      assert.equal((await local()).status, 'nothing')
      commit('fix: totals')
      const second = await local({ dryRun: true })
      assert.equal(second.version, '0.1.2')
      assert.equal(second.commits, 1)
      assert.match(second.changelog, /### Fixed\n\n- Totals/)
    })

    test('an edit to package.json that keeps the version is not a release', async () => {
      const edit = (message: string, extra: object) => {
        writeFileSync(
          join(app, 'package.json'),
          `${JSON.stringify({ name: 'app', version: version(), ...extra }, null, 2)}\n`
        )
        sh(app, 'commit', '-q', '-am', message)
      }
      const first = await local()
      sh(app, 'add', '--', ...first.files)
      sh(app, 'commit', '-q', '-m', `release: v${first.version}`)
      commit('feat: a')
      edit('feat: b', { tool: { version: '1' } })
      edit('feat: c', { tool: { version: '2' } })
      const prepared = await local({ dryRun: true })
      assert.deepEqual(
        prepared.notes.map((n: { text: string }) => n.text).sort(),
        ['A', 'B', 'C']
      )
    })

    test('--since starts over from what shipped, not from a release that failed', async () => {
      const release = async (input: object = {}) => {
        const prepared = await local(input)
        sh(app, 'add', '--', ...prepared.files)
        sh(app, 'commit', '-q', '-m', `release: v${prepared.version}`)
        return prepared
      }
      const shipped = await release()
      const live = sh(app, 'rev-parse', 'HEAD')
      commit('feat: pickup times')
      const failed = await release({ since: live })
      // The failed release's own snapshot is never what it counts from.
      writeFileSync(join(app, 'pikku.surface.json'), 'not a snapshot')
      sh(app, 'commit', '-q', '-am', 'chore: broken snapshot')
      commit('fix: totals')
      const again = await release({ since: live })
      assert.equal(again.previousVersion, shipped.version)
      assert.equal(again.version, failed.version)
      assert.equal(version(), failed.version)
      assert.deepEqual(
        again.notes.map((n: { text: string }) => n.text).sort(),
        ['Pickup times', 'Totals']
      )
      const changelog = readFileSync(join(app, 'CHANGELOG.md'), 'utf-8')
      assert.equal(changelog.match(/^## /gm)?.length, 2)
    })

    test('--since refuses a commit the branch does not build on, and needs --local', async () => {
      await assert.rejects(local({ since: 'nope' }), /not a commit/)
      sh(app, 'checkout', '-q', '-b', 'other')
      commit('feat: elsewhere')
      const elsewhere = sh(app, 'rev-parse', 'HEAD')
      sh(app, 'checkout', '-q', '-')
      for (const since of [elsewhere, '', '^HEAD'])
        await assert.rejects(local({ since }), /not a commit/)
      for (const since of ['HEAD', ''])
        await assert.rejects(
          run(pikkuReleasePrepare, { since }),
          /together with --local/
        )
    })

    test('counts for an app in a subdirectory', async () => {
      mkdirSync(join(app, 'apps'))
      mkdirSync(join(app, 'apps/shop'))
      for (const file of ['package.json', 'CHANGELOG.md', 'pikku.surface.json'])
        sh(app, 'mv', file, `apps/shop/${file}`)
      sh(app, 'commit', '-q', '-m', 'chore: move')
      const repo = app
      app = join(repo, 'apps/shop')
      const first = await local()
      sh(repo, 'add', '--', ...first.files)
      sh(repo, 'commit', '-q', '-m', `release: v${first.version}`)
      assert.equal((await local()).status, 'nothing')
    })

    test('refuses a detached HEAD, and a clone that stops short of the last release', async () => {
      const full = app
      app = join(root, 'shallow')
      sh(root, 'clone', '-q', '--depth', '1', `file://${full}`, app)
      await assert.rejects(local(), /unshallow/)
      app = full
      sh(app, 'checkout', '-q', '--detach')
      await assert.rejects(local(), /No branch is checked out/)
    })

    test('refuses uncommitted changes', async () => {
      writeFileSync(join(app, 'work.txt'), 'half done\n')
      await assert.rejects(local(), /uncommitted changes/)
    })
  })
})
