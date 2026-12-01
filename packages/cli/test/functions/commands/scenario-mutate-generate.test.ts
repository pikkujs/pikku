import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'

import { spliceMutant } from '../../../src/functions/commands/scenario-mutate-core.js'
import { generateMutants } from '../../../src/functions/commands/scenario-mutate-generate.js'

const SOURCE = `import { x } from './x.js'
export const add = async <T,>(a: number, b: number): Promise<number> => a + b
export const check = (n: number) => {
  return n > 1
}
`

describe('scenario mutate generation', () => {
  let dir: string
  before(() => {
    dir = mkdtempSync(join(tmpdir(), 'mutate-generate-'))
    writeFileSync(join(dir, 'a.ts'), SOURCE)
    writeFileSync(join(dir, 'types.d.ts'), 'export declare const y: boolean\n')
  })
  after(() => rm(dir, { recursive: true, force: true }))

  test('each location splices its replacement into the right place', async () => {
    const { mutants, sources } = await generateMutants(dir, ['*.ts'], [])
    assert.deepEqual([...sources.keys()], ['a.ts'])
    const spliced = mutants.map((m) =>
      spliceMutant(sources.get(m.file)!, m.location, m.replacement)
    )
    assert.ok(spliced.includes(SOURCE.replace('a + b', 'a - b')))
    assert.ok(spliced.includes(SOURCE.replace('n > 1', 'n >= 1')))
    assert.equal(mutants.find((m) => m.replacement === 'a - b')!.line, 2)
  })

  test('leaves out excluded mutators', async () => {
    const { mutants } = await generateMutants(
      dir,
      ['a.ts'],
      ['ArithmeticOperator']
    )
    assert.ok(mutants.length > 0)
    assert.ok(!mutants.some((m) => m.mutator === 'ArithmeticOperator'))
  })

  test('a pattern that matches nothing yields nothing', async () => {
    const { mutants } = await generateMutants(dir, ['missing/*.ts'], [])
    assert.deepEqual(mutants, [])
  })
})
