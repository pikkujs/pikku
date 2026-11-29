import { after, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cp, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { envWithoutInheritedRepo } from '@pikku/cli/addon-support'
import {
  isTreeCleanBesidesProjectId,
  readConfigProjectId,
  writeConfigProjectId,
} from '../../src/lib/project-id.js'

const git = (dir: string, ...args: string[]) =>
  execFileSync('git', args, {
    cwd: dir,
    env: envWithoutInheritedRepo(),
    stdio: 'ignore',
  })

// The configured, empty repo is built once and copied per test (#2108).
let template: Promise<string> | undefined
after(async () => {
  if (template) await rm(await template, { recursive: true, force: true })
})

const buildTemplate = async () => {
  const dir = await mkdtemp(join(tmpdir(), 'project-id-template-'))
  git(dir, 'init', '-q')
  git(dir, 'config', 'user.email', 't@t.t')
  git(dir, 'config', 'user.name', 't')
  git(dir, 'config', 'maintenance.auto', 'false')
  return dir
}

const repo = async (config: string) => {
  template ??= buildTemplate()
  const dir = await mkdtemp(join(tmpdir(), 'project-id-'))
  await cp(await template, dir, { recursive: true })
  await writeFile(join(dir, 'pikku.config.json'), config)
  git(dir, 'add', '.')
  git(dir, 'commit', '-qm', 'init')
  return dir
}

describe('projectId in pikku.config.json', () => {
  test('reads it, and returns null without one', async () => {
    const dir = await repo('{\n  "tsconfig": "./tsconfig.json"\n}\n')
    assert.equal(await readConfigProjectId(dir), null)
    await writeConfigProjectId('p1', dir)
    assert.equal((await readConfigProjectId(dir))?.projectId, 'p1')
    await rm(dir, { recursive: true, force: true })
  })

  test('writing adds one line and keeps the formatting', async () => {
    const dir = await repo('{\n    "tsconfig": "./tsconfig.json"\n}\n')
    await writeConfigProjectId('p1', dir)
    assert.equal(
      await readFile(join(dir, 'pikku.config.json'), 'utf8'),
      '{\n    "cloud": { "projectId": "p1" },\n    "tsconfig": "./tsconfig.json"\n}\n'
    )
    await writeConfigProjectId('p2', dir)
    assert.equal((await readConfigProjectId(dir))?.projectId, 'p2')
    await rm(dir, { recursive: true, force: true })
  })

  test('an id-only change does not dirty the tree, any other does', async () => {
    const dir = await repo('{\n  "tsconfig": "./tsconfig.json"\n}\n')
    await writeConfigProjectId('p1', dir)
    assert.equal(await isTreeCleanBesidesProjectId(dir), true)
    await writeFile(join(dir, 'other.txt'), 'x')
    assert.equal(await isTreeCleanBesidesProjectId(dir), false)
    await rm(join(dir, 'other.txt'))
    await writeFile(
      join(dir, 'pikku.config.json'),
      '{\n  "cloud": { "projectId": "p1" },\n  "tsconfig": "./tsconfig.lib.json"\n}\n'
    )
    assert.equal(await isTreeCleanBesidesProjectId(dir), false)
    await rm(dir, { recursive: true, force: true })
  })
})

describe('an existing cloud block', () => {
  test('gets projectId added or replaced inside it', async () => {
    const dir = await repo('{\n  "cloud": {\n    "x": 1\n  },\n  "a": 2\n}\n')
    await writeConfigProjectId('p1', dir)
    assert.equal(
      await readFile(join(dir, 'pikku.config.json'), 'utf8'),
      '{\n  "cloud": {\n    "projectId": "p1",\n    "x": 1\n  },\n  "a": 2\n}\n'
    )
    await writeConfigProjectId('p2', dir)
    assert.equal((await readConfigProjectId(dir))?.projectId, 'p2')
    assert.equal(await isTreeCleanBesidesProjectId(dir), true)
    await rm(dir, { recursive: true, force: true })
  })
})
