import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ConsoleLogger } from '@pikku/core/services'
import { LocalContent } from '@pikku/core/services/local-content'
import { applyPikkuSchemas, loroSchema } from '../src/schema/index.js'
import { KyselyLoroService } from '../src/kysely-loro-service.js'
import { sqliteDb, pgliteDb } from './service-databases.js'

for (const database of [sqliteDb, pgliteDb])
  test(
    database.name +
      ' persists edits, snapshots and historical versions across instances',
    async (t) => {
      const kysely = database()
      const localFileUploadPath = await mkdtemp(join(tmpdir(), 'loro-'))
      t.after(async () => {
        await kysely.destroy()
        await rm(localFileUploadPath, { recursive: true, force: true })
      })
      const content = new LocalContent(
        {
          localFileUploadPath,
          assetUrlPrefix: '/files',
          uploadUrlPrefix: '/upload',
        },
        new ConsoleLogger(),
        'test'
      )
      const options = { kysely, content, snapshotEvery: 2 }
      const a = new KyselyLoroService(options)
      await assert.rejects(a.init(), /missing/)
      await applyPikkuSchemas(kysely, [loroSchema])
      await a.init()
      const b = new KyselyLoroService(options)
      const stale = await b.load('test')
      for (const name of ['hello', 'world', 'after']) {
        const current = await a.load('test')
        current.doc.getMap('values').set('name', name)
        assert.equal(await a.commit('test', current, 'author', name), true)
      }
      assert.equal(await b.commit('test', stale, 'late'), false)
      assert.deepEqual(await a.list(), ['test'])
      assert.deepEqual(
        await new KyselyLoroService({ ...options, collection: 'other' }).list(),
        []
      )
      const row = await kysely
        .selectFrom('pikkuLoroUpdates')
        .select('snapshotKey')
        .where('version', '=', 2)
        .executeTakeFirstOrThrow()
      assert.ok(row.snapshotKey)
      assert.equal(
        (await b.load('test', 1)).doc.getMap('values').get('name'),
        'hello'
      )
      assert.equal(
        (await b.load('test')).doc.getMap('values').get('name'),
        'after'
      )
      assert.deepEqual(
        (await b.history('test', 2)).map((r) => r.metadata),
        ['world', 'hello']
      )
      await assert.rejects(b.load('test', 4), /Unknown/)
      const errors: unknown[] = []
      const offline = new KyselyLoroService({
        ...options,
        content: new LocalContent(
          {
            localFileUploadPath: join(localFileUploadPath, 'empty'),
            assetUrlPrefix: '/files',
            uploadUrlPrefix: '/upload',
          },
          new ConsoleLogger(),
          'test'
        ),
        onError: (error) => errors.push(error),
      })
      assert.equal(
        (await offline.load('test')).doc.getMap('values').get('name'),
        'after'
      )
      assert.equal(errors.length, 1)
    }
  )
