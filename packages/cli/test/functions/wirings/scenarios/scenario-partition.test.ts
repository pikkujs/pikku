import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  declaresScenarios,
  needsFullScenarioBarrel,
  partitionScenarioFunctions,
  partitionScenarioFunctionsMeta,
  partitionScenarioWorkflows,
  withoutScenarios,
  withoutScenarioWorkflows,
} from '../../../../src/functions/wirings/scenarios/scenario-partition.js'

const fn = (name: string) => [
  name,
  { path: `/src/${name}.ts`, exportedName: name },
]

const functionsMeta = {
  createTodo: { pikkuFuncId: 'createTodo' },
  opensPage: { pikkuFuncId: 'opensPage', scenarioStep: true },
  seesText: { pikkuFuncId: 'seesText', scenarioStep: true },
  // A scenario body is a function too — its name, schemas and hashes used to
  // ride into the app meta (and so into every deployed bundle) alongside the
  // steps that were correctly held back.
  loginScenario: { pikkuFuncId: 'loginScenario', scenario: true },
  checkGate: { pikkuFuncId: 'checkGate', harness: true, failOn: 'high' },
} as any

describe('partitioning scenario steps out of the app surface', () => {
  test('a scenario step never lands in the app function registrations', () => {
    const files = new Map([
      fn('createTodo'),
      fn('opensPage'),
      fn('seesText'),
    ] as any)

    const { app, scenario } = partitionScenarioFunctions(
      files as any,
      functionsMeta
    )

    assert.deepEqual([...app.keys()], ['createTodo'])
    assert.deepEqual([...scenario.keys()].sort(), ['opensPage', 'seesText'])
  })

  test('a function with no meta stays on the app side', () => {
    const files = new Map([fn('unknownFunc')] as any)
    const { app, scenario } = partitionScenarioFunctions(
      files as any,
      functionsMeta
    )
    assert.deepEqual([...app.keys()], ['unknownFunc'])
    assert.equal(scenario.size, 0)
  })

  test('the function meta splits the same way the registrations do', () => {
    const { app, scenario } = partitionScenarioFunctionsMeta(functionsMeta)
    assert.deepEqual(Object.keys(app), ['createTodo'])
    assert.deepEqual(Object.keys(scenario).sort(), [
      'loginScenario',
      'opensPage',
      'seesText',
    ])
  })

  test('a scenario body is registered with the steps, not with the app', () => {
    const files = new Map([fn('createTodo'), fn('loginScenario')] as any)
    const { app, scenario } = partitionScenarioFunctions(
      files as any,
      functionsMeta
    )
    assert.deepEqual([...app.keys()], ['createTodo'])
    assert.deepEqual([...scenario.keys()], ['loginScenario'])
  })

  test('a harness gate is registered on neither side', () => {
    const files = new Map([fn('createTodo'), fn('checkGate')] as any)
    const { app, scenario } = partitionScenarioFunctions(
      files as any,
      functionsMeta
    )
    assert.deepEqual([...app.keys()], ['createTodo'])
    assert.equal(scenario.size, 0)
    const metaSplit = partitionScenarioFunctionsMeta(functionsMeta)
    assert.equal('checkGate' in metaSplit.app, false)
    assert.equal('checkGate' in metaSplit.scenario, false)
  })

  test('withoutScenarios leaves only application functions', () => {
    assert.deepEqual(Object.keys(withoutScenarios(functionsMeta)), [
      'createTodo',
    ])
  })
})

describe('partitioning scenarios out of the app workflows', () => {
  const graphMeta = {
    orderWorkflow: { name: 'orderWorkflow', source: 'dsl' },
    codeEditorScenario: { name: 'codeEditorScenario', source: 'scenario' },
  } as any

  test('only a workflow whose source is scenario moves', () => {
    const files = new Map([
      fn('orderWorkflow'),
      fn('codeEditorScenario'),
    ] as any)

    const { appNames, scenarioNames, appFiles, scenarioFiles } =
      partitionScenarioWorkflows(
        ['orderWorkflow', 'codeEditorScenario'],
        files as any,
        graphMeta
      )

    assert.deepEqual(appNames, ['orderWorkflow'])
    assert.deepEqual(scenarioNames, ['codeEditorScenario'])
    assert.deepEqual([...appFiles.keys()], ['orderWorkflow'])
    assert.deepEqual([...scenarioFiles.keys()], ['codeEditorScenario'])
  })

  test('withoutScenarioWorkflows leaves only application workflows', () => {
    assert.deepEqual(Object.keys(withoutScenarioWorkflows(graphMeta)), [
      'orderWorkflow',
    ])
  })

  test('a workflow with no graph meta stays on the app side', () => {
    const { appNames, scenarioNames } = partitionScenarioWorkflows(
      ['dslOnlyWorkflow'],
      new Map() as any,
      graphMeta
    )
    assert.deepEqual(appNames, ['dslOnlyWorkflow'])
    assert.deepEqual(scenarioNames, [])
  })
})

describe('deciding whether a project needs the scenario runtime', () => {
  const noFeatures = new Map()
  const app = { createTodo: functionsMeta.createTodo }

  test('a project with only ordinary functions and workflows does not', () => {
    assert.equal(declaresScenarios([], noFeatures, app as any), false)
  })

  test('a project with a scenario does', () => {
    assert.equal(declaresScenarios(['loginScenario'], noFeatures, app), true)
  })

  test('a project with only a feature does', () => {
    assert.equal(declaresScenarios([], new Map([['f', {}]]), app as any), true)
  })

  test('a project with only a step does, even before it has a scenario', () => {
    assert.equal(
      declaresScenarios([], noFeatures, {
        opensPage: functionsMeta.opensPage,
      } as any),
      true
    )
  })

  test('is forced to the full barrel by the surface build, whatever the project declares', () => {
    assert.equal(declaresScenarios([], noFeatures, app as any, true), true)
  })

  test('a harness gate alone does not', () => {
    assert.equal(
      declaresScenarios([], noFeatures, {
        checkGate: functionsMeta.checkGate,
      } as any),
      false
    )
  })
})

describe('needsFullScenarioBarrel', () => {
  const project = (installed: boolean) => {
    const dir = mkdtempSync(join(tmpdir(), 'scenario-barrel-'))
    mkdirSync(join(dir, 'node_modules'))
    if (installed) {
      const testPackage = join(dir, 'node_modules', '@pikku', 'test')
      mkdirSync(testPackage, { recursive: true })
      writeFileSync(
        join(testPackage, 'package.json'),
        JSON.stringify({ name: '@pikku/test' })
      )
    }
    return dir
  }
  const check = (declared: boolean, bootstrap: boolean, installed: boolean) => {
    const dir = project(installed)
    try {
      return needsFullScenarioBarrel(
        declared,
        bootstrap,
        join(dir, '.pikku', 'scenarios')
      )
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }

  test('bootstrap cannot see the declarations, so an installed test package gets the full barrel', () => {
    assert.equal(check(false, true, true), true)
  })

  test('bootstrap without the test package keeps the barrel that imports nothing from it', () => {
    assert.equal(check(false, true, false), false)
  })

  test('an inspected project that declares nothing gets the stub, installed or not', () => {
    assert.equal(check(false, false, true), false)
  })

  test('an inspected project that declares something gets the full barrel', () => {
    assert.equal(check(true, false, false), true)
  })
})
