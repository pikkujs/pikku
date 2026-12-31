import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { AtomicFunction } from '@pikku/core/services'
import { createValkeyAtomicStore } from '../src/valkey-atomic-store.js'

const schema = {
  '~standard': {
    version: 1 as const,
    vendor: 'test',
    validate: (value: unknown) => ({ value }),
  },
}
const definition: AtomicFunction = {
  name: 'Example',
  description: 'Compile a store call',
  input: schema,
  output: schema,
}

async function library(lua: string) {
  let source = ''
  await createValkeyAtomicStore(
    async (command, args) => {
      assert.equal(command, 'FUNCTION')
      if (args[0] === 'LOAD') source = args[1]!
      return []
    },
    [{ definition, keys: ['rows'], lua }]
  )
  return source
}

test('binding store calls leaves string literals and read-only operations alone', async () => {
  const literal = String.raw`"\\store.increment(\\) and \"store.set(\""`
  const source = await library(`return store.read(keys[1], ${literal})`)
  assert.ok(source.includes(`return store.read(state,keys[1], ${literal})`))
  assert.ok(source.includes('body(nil,keys,'))
  assert.ok(!source.includes('commit(state.pending)'))
})

test('stateful operations get fresh invocation state and preflight writes', async () => {
  const source = await library(
    'store.increment(keys[1], "used", 1)\nreturn true'
  )
  const execute = source.slice(source.indexOf('local function execute('))
  assert.match(execute, /local state=\{/)
  assert.ok(execute.includes('commit(state.pending)'))
  assert.ok(execute.includes('encode(result'))
  assert.ok(
    execute.indexOf('encode(result') < execute.indexOf('commit(state.pending)')
  )
})
