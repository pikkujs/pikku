import { expect, test } from 'bun:test'
import { LoroDoc, LoroService, type LoroUpdate } from '../src/index.js'
import { wireLoro } from '../src/client.js'

function setup() {
  const updates: LoroUpdate[] = []
  const service = new LoroService({
    read: async () => ({ updates }),
    append: async (_, next) => {
      updates.push(next)
      return true
    },
  })
  return { service, updates }
}

test('retries a lost acknowledgement without a second revision or an echo', async () => {
  const { service, updates } = setup()
  let failed = true
  let refresh!: () => void
  const client = await wireLoro({
    doc: new LoroDoc(),
    sync: (v) => service.sync('a', v),
    update: async (bytes) => {
      await service.apply('a', bytes, 'owner')
      if (failed) {
        failed = false
        throw new Error('offline')
      }
    },
    subscribe: (onEdit) => {
      refresh = onEdit
      return () => {}
    },
  })
  client.doc.getMap('cells').set('a', 1)
  await expect(client.flush()).rejects.toThrow('offline')
  await client.sync()
  expect(updates.length).toBe(1)
  const other = new LoroDoc()
  other.getMap('cells').set('b', 2)
  await service.apply('a', other.export({ mode: 'update' }), 'agent')
  refresh()
  await client.flush()
  expect(client.doc.getMap('cells').get('b')).toBe(2)
  expect(updates.map((x) => x.author)).toEqual(['owner', 'agent'])
  client.close()
})

test('incomplete updates and snapshots are refused before acknowledgement', async () => {
  const { service, updates } = setup()
  const doc = new LoroDoc()
  doc.getText('t').insert(0, 'first')
  const from = doc.version()
  doc.getText('t').insert(5, ' second')
  await expect(
    service.apply('a', doc.export({ mode: 'update', from }), 'agent')
  ).rejects.toThrow()
  await expect(
    service.apply('a', doc.export({ mode: 'snapshot' }), 'agent')
  ).rejects.toThrow()
  expect(updates).toHaveLength(0)
})

test('a loaded revision cannot be appended to a different document', async () => {
  const { service, updates } = setup()
  const current = await service.load('one')
  current.doc.getText('slide').insert(0, 'first')
  await expect(service.commit('two', current, 'owner')).rejects.toThrow(
    'Document ID changed'
  )
  expect(updates).toHaveLength(0)
})
