export type Entity = Record<string, unknown>
export type World = Map<string, Entity>

const open = (name: string) =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name, 1)
    request.onupgradeneeded = () => request.result.createObjectStore('entities')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })

export const save = async (name: string, world: World) => {
  const db = await open(name)
  const tx = db.transaction('entities', 'readwrite')
  for (const [id, entity] of world) tx.objectStore('entities').put(entity, id)
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
  db.close()
}

export const load = async (name: string): Promise<World> => {
  const db = await open(name)
  const store = db.transaction('entities').objectStore('entities')
  const world: World = new Map()
  await new Promise<void>((resolve, reject) => {
    const cursor = store.openCursor()
    cursor.onsuccess = () => {
      const c = cursor.result
      if (!c) return resolve()
      world.set(String(c.key), c.value)
      c.continue()
    }
    cursor.onerror = () => reject(cursor.error)
  })
  db.close()
  return world
}
