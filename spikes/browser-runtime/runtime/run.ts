import type { World, Entity } from './world.js'

type Component = { name: string; schema?: { parse: (v: unknown) => unknown } }
export type System = {
  requires: readonly Component[]
  produces: readonly Component[]
  func: (batch: any[]) => Record<string, unknown>[]
}

/** Order systems so each runs after whatever produces what it requires. */
export const schedule = (systems: System[]): System[] => {
  const ordered: System[] = []
  const pending = new Set(systems)
  while (pending.size) {
    const ready = [...pending].find((s) =>
      s.requires.every(
        (r) =>
          ![...pending].some(
            (o) => o !== s && o.produces.some((p) => p.name === r.name)
          )
      )
    )
    if (!ready) throw new Error('Systems depend on each other in a cycle')
    pending.delete(ready)
    ordered.push(ready)
  }
  return ordered
}

/** One synchronous pass. `validate` is the local mode; the browser leaves it off. */
export const tick = (ordered: System[], world: World, validate = false) => {
  for (const system of ordered) {
    const batch: Entity[] = []
    next: for (const entity of world.values()) {
      for (const r of system.requires) if (!(r.name in entity)) continue next
      batch.push(entity)
    }
    const results = system.func(batch)
    for (let i = 0; i < batch.length; i++) {
      for (const p of system.produces) {
        const value = results[i]![p.name]
        if (validate) p.schema!.parse(value)
        batch[i]![p.name] = value
      }
    }
  }
}
