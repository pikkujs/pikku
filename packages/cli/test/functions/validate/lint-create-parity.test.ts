import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { parse as parseToml } from 'smol-toml'
import { newLintConfig } from '../../../src/functions/validate/lint-enable.js'
import { ensureLintSetup } from '../../../../create/src/utils.js'

test('create-pikku writes the policy rules and exemption `pikku enable lint` writes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pikku-create-lint-'))
  try {
    await writeFile(join(dir, 'package.json'), '{}')
    ensureLintSetup(dir)
    const { lint: created } = parseToml(
      await readFile(join(dir, 'bunfig.toml'), 'utf8')
    ) as { lint: Record<string, unknown> }
    // smol-toml builds tables without a prototype
    const plain = JSON.parse(JSON.stringify(created))
    const enabled = newLintConfig()
    assert.deepEqual(plain.plugins, enabled.plugins)
    assert.deepEqual(plain.categories, enabled.categories)
    assert.deepEqual(plain.rules, enabled.rules)
    assert.deepEqual(plain.overrides, enabled.overrides)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
