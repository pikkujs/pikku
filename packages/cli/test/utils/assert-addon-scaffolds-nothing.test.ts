import assert from 'node:assert/strict'
import { test } from 'node:test'

import { assertAddonScaffoldsNothing } from '../../src/utils/assert-addon-scaffolds-nothing.js'

const addon = (scaffold: unknown) => () =>
  assertAddonScaffoldsNothing({ addon: {}, scaffold }, 'pikku.config.json')

test('an addon that turns a scaffold on is refused, naming each one', () => {
  assert.throws(
    addon({ attention: true, rpc: { path: 'x.gen.ts' }, cors: false }),
    /turns on scaffold\.attention, scaffold\.rpc\./
  )
})

test('an addon may name folders and switch features off', () => {
  assert.doesNotThrow(addon({ pikkuDir: 'src/pikku', mock: false }))
  assert.doesNotThrow(addon(undefined))
})

test('an app turns on whatever it likes', () => {
  assert.doesNotThrow(() =>
    assertAddonScaffoldsNothing(
      { scaffold: { attention: true } },
      'pikku.config.json'
    )
  )
})
