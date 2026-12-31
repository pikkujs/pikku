import assert from 'node:assert/strict'
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import { after, describe, test } from 'node:test'
import { runValidate } from '../../../src/functions/validate/validate-registry.js'
import * as PIKKU_CHECKS from '../../../src/functions/validate/checks/index.js'
import { readChecks } from '../../../src/functions/wirings/checks/read-checks.js'

test("every one of Pikku's own checks is exported, so it runs", async () => {
  const dir = join(
    import.meta.dirname,
    '../../../src/functions/validate/checks'
  )
  const declared: string[] = []
  for (const file of await readdir(dir)) {
    if (!file.endsWith('.check.ts')) continue
    const read = readChecks(file, await readFile(join(dir, file), 'utf8'))
    assert.deepEqual(read.problems, [])
    declared.push(...Object.keys(read.found))
  }
  assert.deepEqual(Object.keys(PIKKU_CHECKS).sort(), declared.sort())
})

describe("Pikku's own checks, in projects of several packages", () => {
  const roots: string[] = []
  after(async () => {
    for (const root of roots) await rm(root, { recursive: true })
  })
  const found = async (files: Record<string, string>, id: string) => {
    const root = await mkdtemp(join(tmpdir(), 'pikku-own-'))
    roots.push(root)
    for (const [path, text] of Object.entries(files)) {
      await mkdir(dirname(join(root, path)), { recursive: true })
      await writeFile(join(root, path), text)
    }
    const { findings } = await runValidate(root, { skipTypecheck: true })
    return findings
      .filter((f) => f.id === id)
      .map((f) => relative(root, f.path).split(sep).join('/'))
  }
  const workspace = {
    'package.json': '{"name":"x","workspaces":["apps/*","packages/*"]}',
    'pikku.config.json': '{}',
    'apps/shop/package.json': '{"name":"shop"}',
  }

  test('the CLI checks workflow placement in a workspace addon before generation', async () => {
    const workflow =
      "import { pikkuWorkflowFunc as create } from '#pikku/addon/workflow'; export const load = create({})"
    assert.deepEqual(
      await found(
        {
          ...workspace,
          'packages/load/package.json': '{"name":"load"}',
          'packages/load/pikku.config.json': '{"addon":true}',
          'packages/load/src/functions/load.function.ts': workflow,
          'packages/load/src/wirings/save.workflow.ts': workflow,
        },
        'declaration-layout'
      ),
      ['packages/load/src/functions/load.function.ts']
    )
  })

  test('styling covers a frontend that has its own config', async () => {
    assert.deepEqual(
      await found(
        {
          ...workspace,
          'apps/shop/pikku.config.json': '{}',
          'apps/shop/vite.config.ts': '',
          'apps/shop/index.html': '',
          'apps/shop/src/coverage/A.tsx': '<p style={{ top: 1 }} />',
          'apps/shop/src/B.test.helper.tsx': '<p style={{ top: 1 }} />',
        },
        'app-custom-css'
      ),
      ['apps/shop/src/coverage/A.tsx']
    )
  })

  test('a nested project finds a block package beside it', async () => {
    assert.deepEqual(
      await found(
        {
          ...workspace,
          'apps/shop/pikku.config.json': '{"blocks":["@x/ui"]}',
          'packages/ui/package.json': '{"name":"@x/ui"}',
          'packages/ui/src/blocks/A.tsx': 'export const A = () => null',
        },
        'block-package-missing'
      ),
      []
    )
  })

  const translations = {
    'apps/shop/project.inlang/settings.json':
      '{"baseLocale":"en","locales":["en","de"]}',
    'apps/shop/messages/en.json': '{"a":"A"}',
    'apps/shop/messages/de.json': '{}',
  }
  test("the project's rules hold in its packages", async () => {
    const id = 'i18n-missing-translation'
    const on = await found({ ...workspace, ...translations }, id)
    assert.equal(on.length, 1)
    const off = await found(
      {
        ...workspace,
        ...translations,
        'pikku.config.json': JSON.stringify({
          validate: { rules: { [id]: 'off' } },
        }),
      },
      id
    )
    assert.deepEqual(off, [])
  })

  test('a config that is not JSON stops the run by name, not as broken checks', async () => {
    await assert.rejects(
      found({ ...workspace, 'pikku.config.json': '{ nope' }, 'check-failed'),
      /Invalid JSON in .*pikku\.config\.json/
    )
  })

  test('a role is reported where its list is', async () => {
    const list = 'packages/fn/.pikku/scopes/pikku-roles-meta.gen.json'
    assert.deepEqual(
      await found(
        {
          ...workspace,
          'db/collections.ts': '',
          'packages/fn/package.json': '{"name":"fn"}',
          'packages/fn/pikku.config.json': '{"main":true}',
          [list]: '{"owner":{"scopes":["collections"]}}',
        },
        'collection-system-role'
      ),
      [list]
    )
  })
})
