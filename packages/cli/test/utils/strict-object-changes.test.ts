import { strict as assert } from 'node:assert'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import { strictObjectChanges } from '../../src/utils/strict-object-changes.js'

describe('strictObjectChanges', () => {
  const dir = mkdtempSync(join(tmpdir(), 'strict-objects-'))
  after(() => rmSync(dir, { recursive: true, force: true }))

  const setup = () => {
    const file = join(dir, 'f.ts')
    writeFileSync(
      file,
      `export const greetSchema = z.object({ a: z.string() })\nexport const Out = z.object({ b: z.string() })\n`
    )
    const getInspectorState = async () => ({
      schemaLookup: new Map([
        [
          'GreetInput',
          { sourceFile: file, variableName: 'greetSchema', openObjects: [''] },
        ],
        ['StrictInput', { sourceFile: file, variableName: 'Out' }],
      ]),
    })
    return { file, getInspectorState }
  }

  test('reports what it would rewrite and writes nothing without write', async () => {
    const { file, getInspectorState } = setup()
    const changes = await strictObjectChanges({
      rootDir: dir,
      getInspectorState,
      write: false,
    })
    assert.deepEqual(changes, [{ file: 'f.ts', codemods: ['strict-objects'] }])
    assert.ok(readFileSync(file, 'utf8').includes('greetSchema = z.object('))
  })

  test('rewrites the schemas the inspector named, and only those', async () => {
    const { file, getInspectorState } = setup()
    await strictObjectChanges({ rootDir: dir, getInspectorState, write: true })
    const source = readFileSync(file, 'utf8')
    assert.ok(source.includes('greetSchema = z.strictObject('))
    assert.ok(source.includes('Out = z.object('))
    assert.deepEqual(
      await strictObjectChanges({
        rootDir: dir,
        getInspectorState,
        write: true,
      }),
      []
    )
  })
})
