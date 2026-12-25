import { describe, test } from 'node:test'
import assert from 'node:assert'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

const { runStructureChecks } =
  await import('../../../src/functions/validate/structure-checks.js')

const write = async (root: string, path: string, content: string) => {
  await mkdir(dirname(join(root, path)), { recursive: true })
  await writeFile(join(root, path), content)
}

const withTmp = async (run: (root: string) => Promise<void>) => {
  const root = await mkdtemp(join(tmpdir(), 'pikku-structure-'))
  try {
    await run(root)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

const sdkWorkspace = async (root: string) => {
  await write(root, 'package.json', '{"name":"root","workspaces":["p/*"]}')
  await write(
    root,
    'p/sdk/package.json',
    '{"name":"@acme/sdk","exports":{"./pikku/*":"./src/pikku/*"}}'
  )
  await write(root, 'p/sdk/src/pikku/client.gen.ts', 'export const c = 1\n')
  await write(
    root,
    'p/app/package.json',
    '{"name":"@acme/app","dependencies":{"@acme/sdk":"workspace:*"}}'
  )
  await write(
    root,
    'p/app/src/a.ts',
    "import { c } from '@acme/sdk/pikku/client.gen'\n"
  )
}

const ids = async (projectDir: string, root: string) =>
  (await runStructureChecks(projectDir, root)).map((f) => f.id)

describe('structure checks', () => {
  test('the project at the workspace root is held to the whole workspace', () =>
    withTmp(async (root) => {
      await sdkWorkspace(root)
      await write(root, 'pikku.config.json', '{}')
      assert.ok(
        (await ids(root, root)).includes('workspace-subpath-not-exported')
      )
    }))

  test('a project inside it is not failed over its neighbours', () =>
    withTmp(async (root) => {
      await sdkWorkspace(root)
      await write(root, 'p/app/pikku.config.json', '{}')
      assert.ok(
        !(await ids(join(root, 'p/app'), root)).includes(
          'workspace-subpath-not-exported'
        )
      )
    }))

  test('a single-package app is not told to have packages/functions', () =>
    withTmp(async (root) => {
      await write(root, 'package.json', '{"name":"app"}')
      await write(root, 'pikku.config.json', '{}')
      const found = await ids(root, root)
      assert.ok(found.includes('missing-core'))
      assert.ok(!found.includes('functions-pkg-missing'))
    }))
})
