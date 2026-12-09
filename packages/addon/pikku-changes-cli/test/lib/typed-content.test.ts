import { after, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  refuseTypedContent,
  typedContent,
} from '../../src/lib/typed-content.js'

const made: string[] = []
after(() =>
  made.forEach((dir) => rmSync(dir, { recursive: true, force: true }))
)

const git = async (args: string[]) =>
  execFileSync('git', args, { encoding: 'utf8' })

const SENTENCE =
  "Come as you are: this circle is a slow evening for women who don't want to perform, only to arrive and be [heard](https://a.test/heard)."
const SPOKEN = SENTENCE.replace('[heard](https://a.test/heard)', 'heard')

const project = (files: Record<string, string>, kind = 'website') => {
  const root = mkdtempSync(join(tmpdir(), 'typed-content-'))
  made.push(root)
  const all = {
    'artifacts/references/a.test/reference.json': JSON.stringify({ kind }),
    'artifacts/references/a.test/content/pages/index.json': JSON.stringify({
      blocks: [
        { type: 'heading', text: 'Circle' },
        { type: 'markdown', markdown: SENTENCE },
      ],
    }),
    ...files,
  }
  for (const [path, value] of Object.entries(all)) {
    mkdirSync(join(root, path, '..'), { recursive: true })
    writeFileSync(join(root, path), value)
  }
  execFileSync('git', ['init', '-q', root])
  execFileSync('git', ['-C', root, 'add', '-A'])
  return root
}

describe("the original's text typed into a clone", () => {
  test('is found in a seed and in a component that wraps it over lines', async () => {
    const root = project({
      'db/sqlite-dev-seed.sql': `INSERT INTO s VALUES ('${SPOKEN.replace("'", "''")}');`,
      'apps/app/src/circle.tsx': `<p>\n  ${SPOKEN.replace(/ for /, '\n  for ')}\n</p>`,
    })
    assert.deepEqual(
      (await typedContent(root, git)).map((hit) => hit.file).sort(),
      ['apps/app/src/circle.tsx', 'db/sqlite-dev-seed.sql']
    )
    await assert.rejects(
      refuseTypedContent(root, git, '#3'),
      /#3 is not done: 2 file/
    )
  })

  test('is allowed in the reference, tests and mocks, and short wording anywhere', async () => {
    const root = project({
      'apps/app/messages/en.json': JSON.stringify({ circle: 'Circle' }),
      'packages/functions/.mocks/page.json': JSON.stringify({ text: SPOKEN }),
      'packages/functions/test/page.test.ts': `// ${SPOKEN}`,
    })
    await refuseTypedContent(root, git, '#3')
  })

  test('is not looked for where no website is cloned', async () => {
    const root = project({ 'apps/app/src/a.ts': `// ${SPOKEN}` }, 'codebase')
    await refuseTypedContent(root, git, '#3')
  })
})
