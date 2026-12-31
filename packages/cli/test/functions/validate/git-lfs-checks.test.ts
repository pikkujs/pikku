import assert from 'node:assert'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { runGitLfsChecks } from '../../../src/functions/validate/git-lfs-checks.js'
import { planValidation } from '../../../src/functions/validate/validate-registry.js'
import {
  LFS_EXTENSIONS,
  lfsGitattributesLines,
} from '../../../src/utils/lfs-file-types.js'

const POINTER = `version https://git-lfs.github.com/spec/v1\noid sha256:${'a'.repeat(64)}\nsize 12345\n`
const ALL = lfsGitattributesLines().join('\n') + '\n'
const LFS_FILTER = ['clean', 'smudge', 'process']

const saved = {
  global: process.env.GIT_CONFIG_GLOBAL,
  system: process.env.GIT_CONFIG_NOSYSTEM,
}

// The machine's own git config would decide whether LFS is set up.
before(() => {
  process.env.GIT_CONFIG_GLOBAL = '/dev/null'
  process.env.GIT_CONFIG_NOSYSTEM = '1'
})
after(() => {
  for (const [key, value] of [
    ['GIT_CONFIG_GLOBAL', saved.global],
    ['GIT_CONFIG_NOSYSTEM', saved.system],
  ] as const)
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
})

const write = async (root: string, rel: string, contents: string) => {
  const path = join(root, rel)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, contents)
}

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, stdio: 'pipe' }).toString()

/** A repository whose LFS filter is `cat`, so what is added is stored as it is written. */
const repo = async (
  files: Record<string, string>,
  { filter = true, hook = true } = {}
) => {
  const dir = await mkdtemp(join(tmpdir(), 'pikku-lfs-'))
  git(dir, 'init', '-q')
  if (filter)
    for (const name of LFS_FILTER)
      if (name !== 'process') git(dir, 'config', `filter.lfs.${name}`, 'cat')
  if (hook)
    await write(
      dir,
      '.git/hooks/pre-push',
      '#!/bin/sh\ngit lfs pre-push "$@"\n'
    )
  for (const [path, contents] of Object.entries(files))
    await write(dir, path, contents)
  git(dir, 'add', '-A')
  return dir
}

type Found = {
  id: string
  severity: string
  message: string
  path?: string
  fixHint?: string
}

const check = async (
  dir: string,
  hasGitLfs = true,
  strict = false
): Promise<Found[]> => {
  try {
    return await runGitLfsChecks(dir, {
      strict,
      hasGitLfs: async () => hasGitLfs,
    })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

const ids = (findings: { id: string }[]) => findings.map((f) => f.id).sort()

describe('git lfs checks', () => {
  test('a repository set up for every type, holding pointers committed and files checked out, is clean', async () => {
    const dir = await repo({ '.gitattributes': ALL, 'a.png': POINTER })
    await write(dir, 'a.png', 'the real image bytes')
    assert.deepStrictEqual(await check(dir), [])
  })

  test('a binary file outside LFS is a warning naming it and the line to add', async () => {
    const found = await check(await repo({ 'assets/logo.png': 'bytes' }))
    assert.deepStrictEqual(ids(found), [
      'git-lfs-attributes',
      'git-lfs-untracked-file',
    ])
    const file = found.find((f) => f.id === 'git-lfs-untracked-file')!
    assert.equal(file.severity, 'warn')
    assert.match(file.message, /assets\/logo\.png/)
  })

  test('a project with no binary file is only told, not warned, about missing rules', async () => {
    const found = await check(await repo({ 'logo.svg': '<svg/>' }))
    assert.deepStrictEqual(
      found.map((f) => [f.id, f.severity]),
      [['git-lfs-attributes', 'info']]
    )
  })

  test('the case of an extension does not hide a file, and the generated rules cover it', async () => {
    assert.deepStrictEqual(
      ids(await check(await repo({ 'PHOTO.JPG': 'bytes' }))),
      ['git-lfs-attributes', 'git-lfs-untracked-file']
    )
    const dir = await repo({ '.gitattributes': ALL, 'PHOTO.JPG': POINTER })
    await write(dir, 'PHOTO.JPG', 'real')
    assert.deepStrictEqual(await check(dir), [])
  })

  test('a path given -filter is left in git on purpose', async () => {
    const found = await check(
      await repo({
        '.gitattributes': ALL + 'favicon.ico -filter\n',
        'favicon.ico': 'bytes',
      })
    )
    assert.deepStrictEqual(found, [])
  })

  test('a file routed to LFS but committed as itself is a warning', async () => {
    const found = await check(
      await repo({ '.gitattributes': ALL, 'big.glb': 'x'.repeat(4000) })
    )
    assert.deepStrictEqual(ids(found), ['git-lfs-raw-blob'])
  })

  test('an unfetched pointer warns, and is an error in release mode', async () => {
    for (const [strict, severity] of [
      [false, 'warn'],
      [true, 'error'],
    ] as const) {
      const found = await check(
        await repo({ '.gitattributes': ALL, 'a.png': POINTER }),
        true,
        strict
      )
      assert.deepStrictEqual(
        found.map((f) => [f.id, f.severity]),
        [['git-lfs-pointer', severity]]
      )
    }
  })

  test('without the git-lfs command, a project that uses it is warned', async () => {
    const dir = await repo({ '.gitattributes': ALL })
    assert.deepStrictEqual(ids(await check(dir, false)), ['git-lfs-missing'])
  })

  test('a project that routes nothing is not asked to install git-lfs', async () => {
    assert.deepStrictEqual(
      ids(await check(await repo({ 'a.ts': '' }), false)),
      ['git-lfs-attributes']
    )
  })

  test('a repository without the LFS filter is warned', async () => {
    const dir = await repo({ '.gitattributes': ALL }, { filter: false })
    assert.deepStrictEqual(ids(await check(dir)), ['git-lfs-not-initialized'])
  })

  test('a repository without a pre-push upload is told', async () => {
    const dir = await repo({ '.gitattributes': ALL }, { hook: false })
    assert.deepStrictEqual(ids(await check(dir)), ['git-lfs-no-push-hook'])
  })

  test('many files are counted, never silently cut', async () => {
    const files = Object.fromEntries(
      Array.from({ length: 14 }, (_, i) => [`i${i}.png`, 'x'])
    )
    const found = await check(await repo(files))
    assert.match(
      found.find((f) => f.id === 'git-lfs-untracked-file')!.message,
      /^14 files .* and 4 more$/
    )
  })

  test('a small file committed as itself is told apart from the pointers beside it', async () => {
    const files = Object.fromEntries(
      Array.from({ length: 300 }, (_, i) => [
        `p${i}.png`,
        POINTER.replace('12345', String(i)),
      ])
    )
    const dir = await repo({
      '.gitattributes': ALL,
      ...files,
      'small.png': 'tiny',
      'empty.png': '',
    })
    for (const path of Object.keys(files)) await write(dir, path, 'real')
    const found = await check(dir)
    assert.deepStrictEqual(ids(found), ['git-lfs-raw-blob'])
    assert.match(found[0]!.message, /^1 file .*: small\.png$/)
  })

  test('paths with spaces and unicode are read as they are', async () => {
    const found = await check(await repo({ 'my art/Ünï code.png': 'bytes' }))
    assert.match(
      found.find((f) => f.id === 'git-lfs-untracked-file')!.message,
      /my art\/Ünï code\.png/
    )
  })

  test('a file git does not hold is not reported', async () => {
    const dir = await repo({ '.gitattributes': ALL })
    await write(dir, 'shot.png', 'generated')
    assert.deepStrictEqual(await check(dir), [])
  })

  test('a rule scoped to a path covers the type it holds', async () => {
    const dir = await repo({
      '.gitattributes': 'public/**/*.png filter=lfs\n',
      'public/a/x.png': POINTER,
    })
    await write(dir, 'public/a/x.png', 'real')
    const found = await check(dir)
    assert.deepStrictEqual(ids(found), ['git-lfs-attributes'])
    assert.doesNotMatch(found[0]!.fixHint!, /\[pP\]\[nN\]\[gG\] /)
  })

  test('a conflicted file is not counted once per side', async () => {
    const dir = await repo({ '.gitattributes': ALL })
    const blob = execFileSync('git', ['hash-object', '-w', '--stdin'], {
      cwd: dir,
      input: 'x',
    })
      .toString()
      .trim()
    execFileSync('git', ['update-index', '--index-info'], {
      cwd: dir,
      input: [1, 2, 3].map((n) => `100644 ${blob} ${n}\ta.png\n`).join(''),
    })
    assert.deepStrictEqual(await check(dir), [])
  })

  test('a project below the repository root points at the rules above it', async () => {
    const dir = await repo({
      '.gitattributes': '*.png filter=lfs\n',
      'app/pikku.config.json': '{}',
      'app/a.glb': 'bytes',
    })
    try {
      const found = await runGitLfsChecks(join(dir, 'app'), {
        hasGitLfs: async () => true,
      })
      const rules = found.find((f) => f.id === 'git-lfs-attributes')!
      assert.ok(rules.path!.endsWith('.gitattributes'))
      assert.ok(!rules.path!.endsWith('app/.gitattributes'))
      assert.match(
        found.find((f) => f.id === 'git-lfs-untracked-file')!.message,
        /: a\.glb$/
      )
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('a linked worktree uses the repository’s filter and hook', async () => {
    const dir = await repo({ '.gitattributes': ALL })
    const linked = `${dir}-linked`
    git(dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'x')
    git(dir, 'worktree', 'add', '-q', linked)
    try {
      assert.deepStrictEqual(await check(linked), [])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('husky’s own pre-push counts, and its absence names that file', async () => {
    const husky = async (script: string) => {
      const dir = await repo(
        {
          '.gitattributes': ALL,
          '.husky/_/pre-push': '#!/bin/sh\n. "$(dirname "$0")/h"\n',
          '.husky/pre-push': script,
        },
        { hook: false }
      )
      git(dir, 'config', 'core.hooksPath', '.husky/_')
      return check(dir)
    }
    assert.deepStrictEqual(await husky('git lfs pre-push "$@"\n'), [])
    const found = await husky('bun test\n')
    assert.deepStrictEqual(ids(found), ['git-lfs-no-push-hook'])
    assert.match(found[0]!.fixHint!, /core\.hooksPath.*\.husky\/pre-push/)
  })

  test('a git that cannot answer skips the check instead of failing the run', async () => {
    const dir = await repo({ '.gitattributes': ALL })
    await writeFile(join(dir, '.git/index'), 'not an index')
    const found = await check(dir)
    assert.deepStrictEqual(
      found.map((f) => [f.id, f.severity]),
      [['git-lfs-skipped', 'info']]
    )
  })

  test('an offline partial clone neither downloads nor fails', async () => {
    const source = await repo({
      '.gitattributes': ALL,
      'keep/a.ts': '',
      'far/big.png': 'x'.repeat(4000),
    })
    const clone = `${source}-partial`
    git(
      source,
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@t',
      'commit',
      '-qm',
      'x'
    )
    git(source, 'config', 'uploadpack.allowFilter', 'true')
    git(
      source,
      'clone',
      '-q',
      '--filter=blob:none',
      '--sparse',
      `file://${source}`,
      clone
    )
    git(clone, 'config', 'remote.origin.url', 'file:///nowhere')
    for (const name of ['clean', 'smudge'])
      git(clone, 'config', `filter.lfs.${name}`, 'cat')
    try {
      const found = await check(clone)
      assert.ok(
        found.every((f) => f.severity === 'info'),
        JSON.stringify(found)
      )
    } finally {
      await rm(source, { recursive: true, force: true })
    }
  })

  test(
    'with the real git-lfs, a committed binary is a pointer and the checkout is clean',
    {
      skip:
        spawnSync('git', ['lfs', 'version']).status !== 0 &&
        'git-lfs is not installed',
    },
    async () => {
      const dir = await mkdtemp(join(tmpdir(), 'pikku-lfs-real-'))
      git(dir, 'init', '-q')
      git(dir, 'lfs', 'install', '--local')
      await write(dir, '.gitattributes', ALL)
      await write(dir, 'a.png', 'bytes'.repeat(1000))
      git(dir, 'add', '-A')
      assert.deepStrictEqual(await check(dir), [])
    }
  )

  test('validate.rules turns a finding off or up', async () => {
    const found = await check(
      await repo({
        'pikku.config.json': JSON.stringify({
          validate: {
            rules: {
              'git-lfs-attributes': 'off',
              'git-lfs-untracked-file': 'error',
            },
          },
        }),
        'a.png': 'x',
      })
    )
    assert.deepStrictEqual(
      found.map((f) => [f.id, f.severity]),
      [['git-lfs-untracked-file', 'error']]
    )
  })

  test('a directory that is not a repository is not checked', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pikku-nolfs-'))
    await write(dir, 'package.json', '{"name":"x"}')
    await write(dir, 'pikku.config.json', '{}')
    await write(dir, 'a.png', 'x')
    const plan = await planValidation(dir)
    assert.ok(!plan.some((p) => p.check.id === 'git-lfs'))
    assert.deepStrictEqual(await check(dir), [])
  })

  test('the check is planned once, at the root of a project in a repository', async () => {
    const dir = await repo({
      'package.json': '{"name":"x","workspaces":["packages/*"]}',
      'pikku.config.json': '{}',
      'packages/a/package.json': '{"name":"a"}',
    })
    try {
      const plan = await planValidation(dir)
      assert.deepStrictEqual(
        plan.filter((p) => p.check.id === 'git-lfs').map((p) => p.target.label),
        ['.']
      )
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('the shared list cannot be changed by a caller and keeps text formats in git', () => {
    assert.ok(Object.isFrozen(LFS_EXTENSIONS))
    for (const text of ['svg', 'json', 'gltf', 'lock', 'md'])
      assert.ok(!LFS_EXTENSIONS.includes(text), text)
    assert.equal(new Set(LFS_EXTENSIONS).size, LFS_EXTENSIONS.length)
  })
})
