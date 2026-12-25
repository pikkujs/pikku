import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { readChecks } from '../../../../src/functions/wirings/checks/read-checks.js'

const FILE = 'src/city.check.ts'

describe('checks read from source', () => {
  test('lists each export with its title and file', () => {
    const { found, problems } = readChecks(
      FILE,
      `export const cityMap = pikkuCheck({
        title: 'Everything Appi\\'s doing is on the map',
        func: async ({ meta }, _data, { report }) => {},
      })
      // export const old = pikkuCheck({ title: 'x' })
      export const other = pikkuCheck({ title: "Two", func() {} })`
    )
    assert.deepEqual(problems, [])
    assert.deepEqual(found, {
      cityMap: { title: "Everything Appi's doing is on the map", file: FILE },
      other: { title: 'Two', file: FILE },
    })
  })

  test('refuses a title that only running the file would give', () => {
    const { found, problems } = readChecks(
      FILE,
      'export const a = pikkuCheck({ title: `The ${name}`, func() {} })'
    )
    assert.deepEqual(found, {})
    assert.match(problems[0]!.message, /'a' needs a title/)
  })

  test('does not take a title from inside the function', () => {
    const { problems } = readChecks(
      FILE,
      `export const a = pikkuCheck({ func: () => { show({ title: 'No' }) } })`
    )
    assert.equal(problems.length, 1)
  })

  test('refuses a check in any other file', () => {
    const { problems } = readChecks(
      'src/city.ts',
      `export const a = pikkuCheck({ title: 'A', func() {} })`
    )
    assert.match(problems[0]!.message, /\*\.check\.ts/)
  })
})
