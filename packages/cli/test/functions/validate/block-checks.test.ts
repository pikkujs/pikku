import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { CheckProjects } from '../../../src/functions/validate/check-projects.js'
import { blocks as blocksCheck } from '../../../src/functions/validate/checks/blocks.check.js'

const write = async (root: string, rel: string, content: string) => {
  const file = join(root, rel)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, content)
}

const project = async (blocks: string[] = ['@x/ui']) => {
  const root = await mkdtemp(join(tmpdir(), 'pikku-blocks-'))
  await write(root, 'pikku.config.json', JSON.stringify({ blocks }))
  await write(root, 'package.json', JSON.stringify({ name: '@x/ui' }))
  return root
}

const run = (root: string) => new CheckProjects().run(blocksCheck, root)

const clean = `export const Card = ({ title }: { title: string }) => <h1 title={title}>{title}</h1>\n`

describe('block checks', () => {
  test('only listed packages are checked', async () => {
    const root = await project([])
    await write(
      root,
      'src/blocks/Card.tsx',
      `export const Card = () => <h1>Your app</h1>\n`
    )
    assert.equal(await new CheckProjects().applies(blocksCheck, root), true)
    assert.deepEqual(await run(root), [])
  })

  test('a listed package that does not exist is an error', async () => {
    const root = await project(['@x/ui', '@x/missing'])
    await write(root, 'src/blocks/Card.tsx', clean)
    const missing = (await run(root)).filter(
      (f) => f.id === 'block-package-missing'
    )
    assert.equal(missing.length, 1)
    assert.equal(missing[0].severity, 'error')
    assert.match(missing[0].message, /@x\/missing/)
  })

  test('a listed package with no src/blocks is an error', async () => {
    const root = await project()
    const findings = await run(root)
    assert.equal(findings[0]?.id, 'block-package-no-blocks')
    assert.equal(findings[0]?.severity, 'error')
  })

  test('a literal string in text is an error', async () => {
    const root = await project()
    await write(
      root,
      'src/blocks/Card.tsx',
      `export const Card = () => <h1>Your app</h1>\n`
    )
    const findings = await run(root)
    const error = findings.find((f) => f.id === 'block-literal-string')
    assert.equal(error?.severity, 'error')
    assert.match(error!.message, /Your app/)
    assert.equal(
      findings.some((f) => f.id === 'block-productized'),
      false
    )
  })

  test('a literal string in a text attribute is an error', async () => {
    const root = await project()
    await write(
      root,
      'src/blocks/Card.tsx',
      `export const Card = () => <input placeholder="Search" />\n`
    )
    const findings = await run(root)
    assert.equal(
      findings.filter((f) => f.id === 'block-literal-string').length,
      1
    )
  })

  test('props, class names and symbols are not literal strings', async () => {
    const root = await project()
    await write(
      root,
      'src/blocks/Card.tsx',
      `export const Card = ({ t }: { t: string }) => <div className="flex gap-2" data-id="a">{t} · {'—'}</div>\n`
    )
    const findings = await run(root)
    assert.equal(
      findings.some((f) => f.id === 'block-literal-string'),
      false
    )
  })

  test('missing stories is a warning and the block is still productized', async () => {
    const root = await project()
    await write(root, 'src/blocks/Card.tsx', clean)
    const findings = await run(root)
    assert.equal(
      findings.find((f) => f.id === 'block-missing-stories')?.severity,
      'warn'
    )
    assert.equal(
      findings.find((f) => f.id === 'block-productized')?.severity,
      'info'
    )
  })

  test('a block with stories has no warning', async () => {
    const root = await project()
    await write(root, 'src/blocks/Card.tsx', clean)
    await write(root, 'src/blocks/Card.stories.tsx', `export default {}\n`)
    const findings = await run(root)
    assert.equal(
      findings.some((f) => f.id === 'block-missing-stories'),
      false
    )
    assert.equal(
      findings.some((f) => f.id === 'block-productized'),
      true
    )
  })

  test('stories and tests are not blocks', async () => {
    const root = await project()
    await write(
      root,
      'src/blocks/Card.stories.tsx',
      `export const S = () => <p>Hello</p>\n`
    )
    assert.deepEqual(await run(root), [])
  })

  test("the project's own package wins over one of the same name outside it", async () => {
    const outer = await mkdtemp(join(tmpdir(), 'pikku-blocks-outer-'))
    await write(outer, 'package.json', '{"name":"o","workspaces":["apps/*"]}')
    // A dot-folder, like a worktree inside its repository.
    const root = join(outer, '.worktrees/app')
    await write(root, 'pikku.config.json', '{"blocks":["@x/ui"]}')
    await write(root, 'package.json', '{"name":"@x/ui"}')
    await write(
      root,
      'src/blocks/Card.tsx',
      `export const Card = () => <h1>Your app</h1>\n`
    )
    await write(outer, 'apps/other/package.json', '{"name":"@x/ui"}')
    await write(outer, 'apps/other/src/blocks/Card.tsx', clean)

    const findings = await run(root)
    assert.equal(
      findings.some((f) => f.id === 'block-literal-string'),
      true
    )
  })

  const bad = `export const Card = () => <h1>Your app</h1>\n`
  const ids = async (root: string) => (await run(root)).map((f) => f.id)

  test('the shallowest of two packages of one name wins', async () => {
    const root = await mkdtemp(join(tmpdir(), 'pikku-blocks-deep-'))
    await write(root, 'pikku.config.json', '{"blocks":["@x/ui"]}')
    await write(root, 'packages/ui/package.json', '{"name":"@x/ui"}')
    await write(root, 'packages/ui/src/blocks/Card.tsx', bad)
    const copy = 'examples/demo/packages/ui'
    await write(root, `${copy}/package.json`, '{"name":"@x/ui"}')
    await write(root, `${copy}/src/blocks/Card.tsx`, clean)
    assert.ok((await ids(root)).includes('block-literal-string'))
  })

  test('an outer workspace counts only when the project is in it', async () => {
    const outer = await mkdtemp(join(tmpdir(), 'pikku-blocks-member-'))
    await write(outer, 'package.json', '{"workspaces":["apps/*","ui"]}')
    await write(outer, 'ui/package.json', '{"name":"@x/ui"}')
    await write(outer, 'ui/src/blocks/Card.tsx', clean)
    for (const dir of ['apps/in', '.worktrees/out']) {
      await write(outer, `${dir}/pikku.config.json`, '{"blocks":["@x/ui"]}')
      await write(outer, `${dir}/package.json`, '{"name":"app"}')
    }
    assert.ok((await ids(join(outer, 'apps/in'))).includes('block-productized'))
    assert.deepEqual(await ids(join(outer, '.worktrees/out')), [
      'block-package-missing',
    ])
  })
})
