import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import {
  extensionOf,
  extensionParts,
  extensionProblem,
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
    /gate agents \(judge\)/,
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
    test(`${what}: refused undeclared, accepted when embedded`, () => {
      const refused = extensionProblem({ displayName: 'X' }, inspected, tables)
      assert.match(refused!, names)
      assert.match(refused!, /"embedded"/)
      assert.equal(
        extensionProblem({ extension: 'embedded' }, inspected, tables),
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
      ['tables (t)', 'workflows (w)', 'agents (a, b)']
    )
  })

  test('"addon": true is told to become a block', () => {
    assert.match(
      extensionProblem(true, state(), ['t'])!,
      /Replace "addon": true/
    )
  })
})

describe('a connection', () => {
  test('needs no flag, and may still say it is embedded', () => {
    assert.equal(extensionProblem(true, state(), []), undefined)
    assert.equal(extensionProblem({}, state(), []), undefined)
    assert.equal(
      extensionProblem({ extension: 'embedded' }, state(), []),
      undefined
    )
  })

  test('may ship its own scenarios', () => {
    const scenarios = { workflows: { meta: { checksIt: { scenario: true } } } }
    assert.equal(extensionProblem({}, state(scenarios), []), undefined)
  })

  test('may say how Studio sets up its messaging and webhooks', () => {
    const setups = studio({ messaging: [{}], triggerSources: [{}] })
    assert.equal(extensionProblem({}, state(setups), []), undefined)
  })
})

describe('a sealed addon', () => {
  const sealed = { extension: 'sealed' as const }

  test('may ship a harness or an agent, and nothing that needs an app', () => {
    for (const [what, inspected, tables, names] of PARTS) {
      const problem = extensionProblem(sealed, inspected, tables)
      if (['a harness', 'an agent'].includes(what))
        assert.equal(problem, undefined)
      else assert.match(problem!, names)
    }
  })

  test('a harness or an agent that says nothing may choose either', () => {
    for (const [what, inspected, tables] of PARTS)
      if (['a harness', 'an agent'].includes(what))
        assert.match(
          extensionProblem({}, inspected, tables)!,
          /"sealed".*"embedded"/
        )
  })
})

test('only the two words count, and the old true is told which one it was', () => {
  assert.equal(extensionOf({ extension: 'embedded' }), 'embedded')
  assert.equal(extensionOf({ extension: 'sealed' }), 'sealed')
  for (const addon of [undefined, true, false, {}])
    assert.equal(extensionOf(addon), undefined)
  for (const extension of [true, false, 'server']) {
    const addon = { extension } as unknown as { extension: 'sealed' }
    assert.equal(extensionOf(addon), undefined)
    assert.match(extensionProblem(addon, state(), [])!, /Use "embedded"/)
  }
})

test('pikku.config.json accepts addon.extension and the details of sealing', () => {
  assertKnownConfigKeys(
    {
      addon: { extension: 'sealed', sealed: { addresses: [], keyHeader: 'x' } },
    },
    'pikku.config.json'
  )
})
