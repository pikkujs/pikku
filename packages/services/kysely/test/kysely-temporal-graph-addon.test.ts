import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { addFunction, runPikkuFunc } from '@pikku/core/function'
import { defineGraph, type Graph } from '@pikku/core/graph'
import { pikkuState } from '@pikku/core/state'
import { KyselyGraphService } from '../src/kysely-graph-service.js'
import { applyPikkuSchemas, graphSchema } from '../src/schema/index.js'
import { sqliteDb } from './service-databases.js'

const db = sqliteDb()
after(() => db.destroy())

const care = defineGraph({
  name: 'addonCare',
  temporal: true,
  relations: { sees: { from: 'clinician', to: 'patient' } },
})

test('an addon keeps backdated history through the Kysely provider', async () => {
  await applyPikkuSchemas(db, [graphSchema])
  let clock = 10_000
  const provider = new KyselyGraphService(db, { now: () => clock })

  // What the CLI generates for an addon that declares one temporal graph.
  const addon = '@test/temporal-addon'
  pikkuState(addon, 'package', 'bindNamedServices', {
    graph: async (graph) => ({ addonCare: care.bind(graph) }),
  })
  addFunction(
    'history',
    {
      func: async ({ graph }: any) => {
        const scoped: Graph<typeof care.relations, true> =
          graph.addonCare.scope('ada')
        const who = care.node('clinician', 'grace')
        const patient = care.node('patient', 'ada')
        await scoped.sees.connect(who, patient, { at: 1000 })
        clock = 20_000
        await scoped.sees.disconnect(who, patient, { at: 3000 })
        return [
          await scoped.sees.at(999).has(who, patient),
          await scoped.sees.at(2000, { knownAt: 10_000 }).has(who, patient),
          await scoped.sees.at(4000, { knownAt: 10_000 }).has(who, patient),
          await scoped.sees.at(4000, { knownAt: 20_000 }).has(who, patient),
          await scoped.sees.at(2000, { knownAt: 9999 }).has(who, patient),
        ]
      },
      auth: false,
    },
    addon
  )
  pikkuState(addon, 'function', 'meta').history = {
    pikkuFuncId: 'history',
    sessionless: true,
  } as any

  const logger = { info() {}, warn() {}, error() {}, debug() {} }
  const result = await runPikkuFunc('rpc', 'history', 'history', {
    singletonServices: { logger, graph: provider } as any,
    data: () => ({}),
    wire: {},
    packageName: addon,
  })
  assert.deepEqual(result, [false, true, true, false, false])
})
