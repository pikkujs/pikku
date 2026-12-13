import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import {
  applyMetaOverrides,
  canonicalLocale,
  checkMetaOverrides,
  localeFallbackChain,
  mergeMetaOverrides,
  placeholdersOf,
} from '../../src/meta/meta-overrides.js'

const functions = {
  getUser: {
    pikkuFuncId: 'getUser',
    title: 'Get user',
    description: 'Reads the user {userId}',
  },
  listUsers: { pikkuFuncId: 'listUsers', title: 'List users' },
}

const workflows = {
  projectStart: {
    name: 'projectStart',
    title: 'Project start',
    nodes: {
      'Make the project': {
        nodeId: 'Make the project',
        stepName: 'Make the project',
      },
      step_1: { nodeId: 'step_1', flow: 'parallel' },
    },
    plannedSteps: [{ stepName: 'Make the project' }],
  },
}

const scopes = {
  billing: {
    name: 'billing',
    displayName: 'Billing',
    scopes: { read: { description: 'Read invoices' } },
  },
}

describe('placeholdersOf', () => {
  test('lists each {name} once, sorted', () => {
    assert.deepEqual(placeholdersOf('{b} and {a} and {b}'), ['a', 'b'])
  })
  test('ignores braces that are not a plain name', () => {
    assert.deepEqual(placeholdersOf('{ a } {1x} {count, plural} {}'), [])
  })
})

describe('localeFallbackChain', () => {
  test('goes from the most specific tag to its language', () => {
    assert.deepEqual(localeFallbackChain('de-AT'), ['de-AT', 'de'])
    assert.deepEqual(localeFallbackChain('zh_Hant_TW'), [
      'zh-Hant-TW',
      'zh-Hant',
      'zh',
    ])
    assert.deepEqual(localeFallbackChain('de'), ['de'])
  })
})

describe('mergeMetaOverrides', () => {
  test('the earlier tree wins per leaf; the later fills the gaps', () => {
    assert.deepEqual(
      mergeMetaOverrides(
        { function: { getUser: { title: 'Benutzer holen' } } },
        undefined,
        {
          function: {
            getUser: {
              title: 'Benutzer abrufen',
              description: 'Liest {userId}',
            },
          },
        }
      ),
      {
        function: {
          getUser: { title: 'Benutzer holen', description: 'Liest {userId}' },
        },
      }
    )
  })
  test('no trees is an empty tree', () => {
    assert.deepEqual(mergeMetaOverrides(), {})
  })
})

describe('applyMetaOverrides', () => {
  test('replaces translated properties and keeps the English of the rest', () => {
    const out = applyMetaOverrides('function', functions, {
      function: { getUser: { title: 'Benutzer abrufen' } },
    })
    assert.equal(out.getUser.title, 'Benutzer abrufen')
    assert.equal(out.getUser.description, 'Reads the user {userId}')
    assert.equal(out.listUsers, functions.listUsers)
    assert.equal(functions.getUser.title, 'Get user', 'the input was mutated')
  })

  test('with nothing to apply, hands back the same object', () => {
    assert.equal(
      applyMetaOverrides('function', functions, undefined),
      functions
    )
    assert.equal(applyMetaOverrides('function', functions, {}), functions)
    assert.equal(
      applyMetaOverrides('function', functions, {
        secret: { getUser: { description: 'x' } },
      }),
      functions
    )
  })

  test('never adds a property the English does not have', () => {
    const out = applyMetaOverrides('function', functions, {
      function: {
        listUsers: { description: 'Listet' },
        missing: { title: 'x' },
      },
    })
    assert.equal(out, functions)
  })

  test('puts a translated step name on displayName, keeping stepName as the identity', () => {
    const out = applyMetaOverrides('workflow', workflows, {
      workflow: {
        projectStart: { node: { 'Make the project': 'Projekt anlegen' } },
      },
    })
    const node = out.projectStart.nodes['Make the project'] as any
    assert.equal(node.displayName, 'Projekt anlegen')
    assert.equal(node.stepName, 'Make the project')
    assert.deepEqual(out.projectStart.plannedSteps, [
      { stepName: 'Make the project', displayName: 'Projekt anlegen' },
    ])
  })

  test('walks a scope tree', () => {
    const out = applyMetaOverrides('scope', scopes, {
      scope: {
        billing: { scopes: { read: { description: 'Rechnungen lesen' } } },
      },
    })
    assert.equal(out.billing.scopes.read.description, 'Rechnungen lesen')
    assert.equal(out.billing.displayName, 'Billing')
  })
})

describe('checkMetaOverrides', () => {
  const english = { function: functions, workflow: workflows, scope: scopes }

  test('a partial catalog is fine: a missing translation is never a finding', () => {
    const { findings, leaves } = checkMetaOverrides(
      { function: { getUser: { title: 'Benutzer abrufen' } } },
      english
    )
    assert.deepEqual(findings, [])
    assert.deepEqual(leaves, [
      {
        path: ['function', 'getUser', 'title'],
        text: 'Benutzer abrufen',
        english: 'Get user',
      },
    ])
  })

  test('refuses an override of an entry that does not exist, naming the nearest', () => {
    const { findings } = checkMetaOverrides(
      { function: { getUsr: { title: 'x' } } },
      english
    )
    assert.equal(findings.length, 1)
    assert.equal(findings[0]!.problem, 'orphan')
    assert.deepEqual(findings[0]!.nearest, ['function', 'getUser'])
    assert.match(findings[0]!.message, /did you mean 'function\.getUser'/)
  })

  test('refuses a property the entry has no English for, or that is not text', () => {
    const { findings } = checkMetaOverrides(
      {
        function: {
          listUsers: { description: 'Listet' },
          getUser: { pikkuFuncId: 'x', titel: 'y' },
        },
      },
      english
    )
    assert.deepEqual(
      findings.map((f) => [f.problem, f.path.join('.'), f.nearest?.join('.')]),
      [
        ['orphan', 'function.listUsers.description', undefined],
        ['orphan', 'function.getUser.pikkuFuncId', undefined],
        ['orphan', 'function.getUser.titel', 'function.getUser.title'],
      ]
    )
  })

  test('refuses an unknown kind', () => {
    const { findings } = checkMetaOverrides({ functions: {} }, english)
    assert.deepEqual(findings[0]!.nearest, ['function'])
  })

  test('refuses placeholders that differ from the English', () => {
    const { findings } = checkMetaOverrides(
      { function: { getUser: { description: 'Liest den Benutzer {id}' } } },
      english
    )
    assert.equal(findings[0]!.problem, 'placeholder-mismatch')
    assert.match(findings[0]!.message, /\{id\}.*\{userId\}/)
  })

  test('refuses a dropped placeholder, and accepts a reordered one', () => {
    assert.equal(
      checkMetaOverrides(
        { function: { getUser: { description: 'Liest' } } },
        english
      ).findings[0]!.problem,
      'placeholder-mismatch'
    )
    assert.deepEqual(
      checkMetaOverrides(
        { function: { getUser: { description: '{userId}: lesen' } } },
        english
      ).findings,
      []
    )
  })

  test('refuses a value that is not a string', () => {
    const { findings } = checkMetaOverrides(
      { function: { getUser: { title: 3 } } },
      english
    )
    assert.equal(findings[0]!.problem, 'invalid')
  })

  test('checks workflow steps and refuses a node with no static step name', () => {
    const ok = checkMetaOverrides(
      {
        workflow: {
          projectStart: { node: { 'Make the project': 'Projekt anlegen' } },
        },
      },
      english
    )
    assert.deepEqual(ok.findings, [])
    const bad = checkMetaOverrides(
      {
        workflow: {
          projectStart: { node: { step_1: 'x', 'Make the projekt': 'y' } },
        },
      },
      english
    )
    assert.deepEqual(
      bad.findings.map((f) => [f.path.join('.'), f.nearest?.join('.')]),
      [
        ['workflow.projectStart.node.step_1', undefined],
        [
          'workflow.projectStart.node.Make the projekt',
          'workflow.projectStart.node.Make the project',
        ],
      ]
    )
  })

  test('checks scope children', () => {
    const { findings } = checkMetaOverrides(
      { scope: { billing: { scopes: { reed: { description: 'x' } } } } },
      english
    )
    assert.deepEqual(findings[0]!.nearest, [
      'scope',
      'billing',
      'scopes',
      'read',
    ])
  })

  test("checks an app's addon branch against that add-on's English", () => {
    const addons = { greeter: { function: { wave: { title: 'Wave' } } } }
    assert.deepEqual(
      checkMetaOverrides(
        { addon: { greeter: { function: { wave: { title: 'Winken' } } } } },
        english,
        addons
      ).findings,
      []
    )
    const { findings } = checkMetaOverrides(
      { addon: { greter: {}, greeter: { function: { wav: { title: 'x' } } } } },
      english,
      addons
    )
    assert.deepEqual(
      findings.map((f) => f.nearest?.join('.')),
      ['addon.greeter', 'addon.greeter.function.wave']
    )
  })

  test('refuses an addon branch in an add-on, and nested addon branches', () => {
    assert.equal(
      checkMetaOverrides({ addon: {} }, english, false).findings[0]!.problem,
      'addon-in-addon'
    )
    const nested = checkMetaOverrides(
      { addon: { greeter: { addon: {} } } },
      english,
      { greeter: {} }
    )
    assert.equal(nested.findings[0]!.problem, 'addon-in-addon')
  })

  test('refuses a catalog that is not an object', () => {
    assert.equal(
      checkMetaOverrides([], english).findings[0]!.problem,
      'invalid'
    )
  })
})

describe('request-supplied locales', () => {
  test('canonicalises casing and separators', () => {
    assert.equal(canonicalLocale('de-at'), 'de-AT')
    assert.equal(canonicalLocale('DE_at'), 'de-AT')
    assert.equal(canonicalLocale(' zh-hant-tw '), 'zh-Hant-TW')
    assert.deepEqual(localeFallbackChain('DE-at'), ['de-AT', 'de'])
  })
  test('anything that is not a plain tag is no locale at all', () => {
    for (const bad of [
      '../../etc/passwd',
      '..',
      'de/../../x',
      'de\\x',
      'de.json',
      'de\u0000',
      '',
      '   ',
      'x',
      'a'.repeat(100),
      '12',
      'de-',
    ]) {
      assert.equal(canonicalLocale(bad), null, JSON.stringify(bad))
      assert.deepEqual(localeFallbackChain(bad), [])
    }
    assert.equal(canonicalLocale(undefined), null)
  })
})

const english = { function: functions, workflow: workflows, scope: scopes }

describe('own keys only', () => {
  test('an own __proto__ key cannot change the merged prototype', () => {
    const evil = JSON.parse(
      '{"function":{"__proto__":{"polluted":{"title":"x"}}}}'
    )
    const merged = mergeMetaOverrides(evil, {
      function: { getUser: { title: 'a' } },
    })
    assert.equal(Object.getPrototypeOf(merged.function), Object.prototype)
    assert.equal((merged.function as any).polluted, undefined)
    assert.equal(({} as any).polluted, undefined)
    assert.deepEqual(merged.function!.getUser, { title: 'a' })
  })
  test('addon.constructor is an add-on orphan, not an entry orphan', () => {
    const { findings } = checkMetaOverrides(
      { addon: { constructor: { function: {} } } },
      english,
      {}
    )
    assert.equal(findings.length, 1)
    assert.match(findings[0]!.message, /installed add-on/)
    const entry = checkMetaOverrides(
      { function: { constructor: { title: 'x' } } },
      english
    )
    assert.equal(entry.findings[0]!.problem, 'orphan')
  })
  test('overlay ignores inherited ids', () => {
    const out = applyMetaOverrides('function', functions, {
      function: JSON.parse(
        '{"__proto__":{"title":"x"},"toString":{"title":"y"}}'
      ),
    })
    assert.equal(out, functions)
  })
})

describe('empty translations', () => {
  test('an empty string is refused, and never blanks the text at runtime', () => {
    const { findings } = checkMetaOverrides(
      { function: { getUser: { title: '' } } },
      english
    )
    assert.equal(findings[0]!.problem, 'invalid')
    assert.match(findings[0]!.message, /not empty/)
    const out = applyMetaOverrides('function', functions, {
      function: { getUser: { title: '  ' } },
    })
    assert.equal(out.getUser.title, 'Get user')
  })
})

describe('graph workflow nodes', () => {
  const graph = {
    onboarding: {
      name: 'onboarding',
      title: 'Onboarding',
      nodes: {
        sendMail: { nodeId: 'sendMail', func: 'sendWelcomeMail' },
        fan: { nodeId: 'fan', flow: 'parallel' },
      },
    },
  }
  test('a graph node with no stepName is addressed by its node id', () => {
    const ok = checkMetaOverrides(
      { workflow: { onboarding: { node: { sendMail: 'Mail senden' } } } },
      { workflow: graph }
    )
    assert.deepEqual(ok.findings, [])
    const out = applyMetaOverrides('workflow', graph, {
      workflow: { onboarding: { node: { sendMail: 'Mail senden', fan: 'x' } } },
    })
    assert.equal(
      (out.onboarding.nodes.sendMail as any).displayName,
      'Mail senden'
    )
    assert.equal((out.onboarding.nodes.fan as any).displayName, undefined)
    const bad = checkMetaOverrides(
      { workflow: { onboarding: { node: { fan: 'x' } } } },
      { workflow: graph }
    )
    assert.equal(bad.findings[0]!.problem, 'orphan')
  })
})

describe('add-on whose meta cannot be found', () => {
  test('says so instead of claiming the add-on does not exist', () => {
    const { findings } = checkMetaOverrides(
      { addon: { greeter: { function: { wave: { title: 'x' } } } } },
      english,
      { greeter: null }
    )
    assert.equal(findings.length, 1)
    assert.match(findings[0]!.message, /no meta that could be found/)
    assert.doesNotMatch(findings[0]!.message, /does not exist/)
  })
})
