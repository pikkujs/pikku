import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import {
  extensionParts,
  isExtension,
  undeclaredExtension,
} from '../../../../src/functions/wirings/package/addon-extension.js'
import { assertKnownConfigKeys } from '../../../../src/utils/config-keys.js'

type State = Parameters<typeof extensionParts>[0]

/** A connection: functions only, which this rule never looks at. */
const state = (over: object = {}): State =>
  ({
    agents: { agentsMeta: {} },
    workflows: { meta: {} },
    ...over,
  }) as unknown as State

const studio = (over: object) => ({
  studio: { title: 'X', file: 'x.ts', screens: [], ...over },
})

const PARTS: Array<[string, State, string[], RegExp]> = [
  ['tables', state(), ['notes_item'], /tables \(notes_item\)/],
  [
    'an agent',
    state({ agents: { agentsMeta: { helper: {} } } }),
    [],
    /agents \(helper\)/,
  ],
  [
    'a workflow',
    state({ workflows: { meta: { nightly: {} } } }),
    [],
    /workflows \(nightly\)/,
  ],
  [
    'a harness',
    state({ harness: { harnessesMeta: { build: {} }, gateAgentsMeta: {} } }),
    [],
    /harnesses \(build\)/,
  ],
  [
    'an agent that guards a harness',
    state({ harness: { harnessesMeta: {}, gateAgentsMeta: { judge: {} } } }),
    [],
    /agents \(judge\)/,
  ],
  ['a screen', state(studio({ screens: [{}] })), [], /Studio screens/],
  ['a widget', state(studio({ widgets: [{}] })), [], /Studio screens/],
  ['a thing', state(studio({ things: [{}] })), [], /Studio screens/],
  [
    'an arranged screen',
    state(studio({ arrangedScreens: [{}] })),
    [],
    /Studio screens/,
  ],
]

describe('an addon that ships more than a connection', () => {
  for (const [what, inspected, tables, names] of PARTS) {
    test(`${what}: refused undeclared, accepted as an extension`, () => {
      const refused = undeclaredExtension(
        { displayName: 'X' },
        inspected,
        tables
      )
      assert.match(refused!, names)
      assert.match(refused!, /"extension": true/)
      assert.ok(undeclaredExtension({ extension: false }, inspected, tables))
      assert.equal(
        undeclaredExtension({ extension: true }, inspected, tables),
        undefined
      )
    })
  }

  test('names every part at once, in order', () => {
    assert.deepEqual(
      extensionParts(
        state({
          agents: { agentsMeta: { b: {}, a: {} } },
          workflows: { meta: { w: {} } },
        }),
        ['t']
      ),
      ['tables (t)', 'agents (a, b)', 'workflows (w)']
    )
  })

  test('"addon": true is told to become a block', () => {
    assert.match(
      undeclaredExtension(true, state(), ['t'])!,
      /Replace "addon": true/
    )
  })
})

describe('a connection', () => {
  test('needs no flag, and may still say it is an extension', () => {
    assert.equal(undeclaredExtension(true, state(), []), undefined)
    assert.equal(undeclaredExtension({}, state(), []), undefined)
    assert.equal(
      undeclaredExtension({ extension: true }, state(), []),
      undefined
    )
  })

  test('may ship its own scenarios', () => {
    const scenarios = { workflows: { meta: { checksIt: { scenario: true } } } }
    assert.equal(undeclaredExtension({}, state(scenarios), []), undefined)
  })

  test('may say how Studio sets up its messaging and webhooks', () => {
    const setups = studio({ messaging: [{}], triggerSources: [{}] })
    assert.equal(undeclaredExtension({}, state(setups), []), undefined)
  })
})

test('only true makes an extension', () => {
  assert.equal(isExtension({ extension: true }), true)
  for (const addon of [undefined, true, false, {}, { extension: false }])
    assert.equal(isExtension(addon), false)
})

test('pikku.config.json accepts addon.extension', () => {
  assertKnownConfigKeys({ addon: { extension: true } }, 'pikku.config.json')
})
