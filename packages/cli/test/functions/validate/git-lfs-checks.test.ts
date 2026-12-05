import assert from 'node:assert'
import { execFileSync } from 'node:child_process'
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

const check = async (
  dir: string,
  hasGitLfs = true
): Promise<{ id: string; severity: string; message: string }[]> => {
  try {
    return await runGitLfsChecks(dir, { hasGitLfs: async () => hasGitLfs })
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

  test('an unfetched pointer in the checkout is an error', async () => {
    const found = await check(
      await repo({ '.gitattributes': ALL, 'a.png': POINTER })
    )
    assert.deepStrictEqual(
      found.map((f) => [f.id, f.severity]),
      [['git-lfs-pointer', 'error']]
    )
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

  test('the shared list keeps text formats in git', () => {
    for (const text of ['svg', 'json', 'gltf', 'lock', 'md'])
      assert.ok(!LFS_EXTENSIONS.includes(text), text)
    assert.equal(new Set(LFS_EXTENSIONS).size, LFS_EXTENSIONS.length)
  })
})
