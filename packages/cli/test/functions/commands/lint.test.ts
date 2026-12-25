import assert from 'node:assert'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { findLintRoot } from '../../../src/functions/commands/lint.js'

const tree = async (files: Record<string, unknown>) => {
  const root = await mkdtemp(join(tmpdir(), 'pikku-lint-root-'))
  for (const [file, body] of Object.entries(files)) {
    await mkdir(join(root, file, '..'), { recursive: true })
    await writeFile(join(root, file), JSON.stringify(body))
  }
  return root
}

describe('findLintRoot', () => {
  const files = {
    'package.json': { workspaces: ['apps/*'] },
    'apps/shop/package.json': {},
    'apps/shop/pikku.config.json': {},
    'apps/shop/packages/functions/package.json': {},
    'apps/shop/packages/functions/pikku.config.json': { main: true },
  }

  test('a project inside a workspace is linted on its own', async () => {
    const root = await tree(files)
    try {
      const shop = join(root, 'apps/shop')
      assert.equal(await findLintRoot(shop), shop)
      assert.equal(
        await findLintRoot(join(shop, 'packages/functions')),
        shop,
        'a main package defers to the project above it'
      )
      assert.equal(await findLintRoot(root), root)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
