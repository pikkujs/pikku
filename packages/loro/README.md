# @pikku/loro

Install alongside `@pikku/kysely` for durable documents. Apply `loroSchema`
through the existing Pikku schema migration before serving requests.

```ts
import { KyselyLoroService } from '@pikku/kysely/loro'

const documents = new KyselyLoroService({
  kysely,
  content,
  collection: projectId,
})
await documents.init()
const current = await documents.load(id)
current.doc.getText('title').insert(0, 'Draft ')
if (!(await documents.commit(id, current, session.userId))) {
  throw new Error('Reload and revalidate the edit')
}
```

Derive the collection and author from authenticated access. For trusted editors
of the entire document, wire `wireLoro` from `@pikku/loro/client` to authorized
functions that call `sync(id, vector)` and `apply(id, update, author)`. Start
with an empty replica or a previously acknowledged one. Call `sync()` on
reconnect, `await flush()` before closing and `close()` to unsubscribe.
Use `subscribe` for remote invalidations. Keep presence in Pikku rooms.

Each append saves a binary Loro update encoded as base64 in SQL. Passing
ContentService enables private snapshots every 250 appends by default.
Set `snapshotEvery` to zero to disable them. Updates remain available for
revision reads. The application owns retention and access control.
