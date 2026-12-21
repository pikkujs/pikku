import { afterEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { createInstrumenter } from 'istanbul-lib-instrument'
import { IstanbulCoverageService } from '@pikku/core/services/istanbul-coverage'

const FILE = '/proj/src/one-liners.function.js'

const SOURCE = `
const wrap = (func) => func
exports.oneLine = wrap((n) => n + 1)
exports.guarded = (item) => {
  if (!item) throw new Error('no item')
  return item
}
exports.sized = (n) => {
  if (n > 5) return 'big'; else return 'small'
}
`

const load = () => {
  const code = createInstrumenter({ compact: false }).instrumentSync(
    SOURCE,
    FILE
  )
  const exports: Record<string, (value?: unknown) => unknown> = {}
  new Function('exports', code)(exports)
  return exports
}

const service = new IstanbulCoverageService()
const hitsOn = async (line: number) =>
  (await service.takeCoverage()).lineHits.get(FILE)?.get(line)

afterEach(() => {
  delete (globalThis as { __coverage__?: unknown }).__coverage__
})

describe('line hits from instrumented code', () => {
  test('a one-line guard is missed until it throws', async () => {
    const { guarded } = load()
    await service.reset()
    guarded!('mug')
    assert.equal(await hitsOn(5), 0)
    assert.equal(await hitsOn(6), 1)
    assert.throws(() => guarded!())
    assert.equal(await hitsOn(5), 1)
  })

  test('a function written on one line is covered when it runs after a reset', async () => {
    const { oneLine } = load()
    assert.equal(await hitsOn(3), 0, 'loading the file does not run it')
    await service.reset()
    assert.equal(oneLine!(1), 2)
    assert.equal(await hitsOn(3), 1)
  })

  test('a line with two outcomes is missed until both have run', async () => {
    const { sized } = load()
    await service.reset()
    sized!(9)
    assert.equal(await hitsOn(9), 0)
    sized!(1)
    assert.equal(await hitsOn(9), 1)
  })
})
