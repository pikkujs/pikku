import {
  pikkuFeature,
  pikkuScenario,
  pikkuScenarioStep,
} from '#pikku/scenarios'
import { LoroDoc } from '@pikku/loro'
import { wireLoro } from '@pikku/loro/client'
import { KyselyLoroService } from '@pikku/kysely/loro'
import {
  applyPikkuSchemas,
  loroSchema,
  type KyselyPikkuDB,
} from '@pikku/kysely'
import { Kysely, CamelCasePlugin, SqliteDialect } from 'kysely'
import Database from 'better-sqlite3'

export type Result = { first: string; second: string; version: number }

export const convergeDocuments = pikkuScenarioStep<{ id: string }, Result>({
  name: 'convergeDocuments',
  description: 'Save independent edits and recover them from storage',
  default: async (_services, { id }) => {
    const kysely = new Kysely<KyselyPikkuDB>({
      dialect: new SqliteDialect({ database: new Database(':memory:') }),
      plugins: [new CamelCasePlugin()],
    })
    try {
      await applyPikkuSchemas(kysely, [loroSchema])
      const a = new KyselyLoroService({ kysely })
      const b = new KyselyLoroService({ kysely })
      const connect = (service: KyselyLoroService, author: string) =>
        wireLoro({
          doc: new LoroDoc(),
          sync: (version) => service.sync(id, version),
          update: (bytes) => service.apply(id, bytes, author),
        })
      const alice = await connect(a, 'alice')
      const bob = await connect(b, 'bob')
      alice.doc.getMap('cells').set('a', 'one')
      bob.doc.getMap('cells').set('b', 'two')
      await Promise.all([alice.flush(), bob.flush()])
      await alice.sync()
      const cells = alice.doc.getMap('cells')
      const first = String(cells.get('b'))
      alice.close()
      bob.close()
      const recovered = await new KyselyLoroService({ kysely }).load(id)
      return {
        first,
        second: String(recovered.doc.getMap('cells').get('a')),
        version: recovered.version,
      }
    } finally {
      await kysely.destroy()
    }
  },
})
export const checkDocument = pikkuScenarioStep<Result, void>({
  name: 'checkDocument',
  description: 'Both edits survive with a single revision each',
  default: async (_services, { first, second, version }) => {
    if (first !== 'two' || second !== 'one' || version !== 2)
      throw new Error('Lost or duplicated a document edit')
  },
})
export const recoverDocument = pikkuScenario<void, void>({
  title: 'Two independent editors recover a shared document',
  func: async (_services, _data, { scenario }) => {
    const saved = await scenario.when(
      'edit on separate hosts',
      'convergeDocuments',
      { id: 'demo' }
    )
    await scenario.then(
      'read both changes after restart',
      'checkDocument',
      saved
    )
  },
})
export const loroFeature = pikkuFeature({
  name: 'Shared documents',
  description: 'Concurrent editing and durable recovery',
  scenarios: [recoverDocument],
})
