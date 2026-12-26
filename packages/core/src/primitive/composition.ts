import type { defineSystem } from './index.js'

type System = Parameters<typeof defineSystem>[0]
type Group = { readonly [name: string]: System | Group }
type Graph = {
  readonly inputs: readonly string[]
  readonly systems: Readonly<
    Record<
      string,
      {
        readonly requires: readonly string[]
        readonly produces: readonly string[]
      }
    >
  >
}

/** Resolve a snapshot without executing handlers. Accepts the inspector's
 * serialised graph as well as a graph returned by wireWorld. */
export function validateWorld(graph: Graph, disabled: readonly string[] = []) {
  const paths = Object.keys(graph.systems).sort()
  const available = new Set(graph.inputs)
  const excluded = new Set<string>()
  for (const name of disabled) {
    const matches = paths.filter(
      (path) => path === name || path.startsWith(name + '.')
    )
    if (!matches.length)
      throw new Error('Unknown world system or group: ' + name)
    for (const path of matches) excluded.add(path)
  }
  const pending = new Set(paths.filter((path) => !excluded.has(path)))
  const levels: string[][] = []
  while (pending.size) {
    const ready = [...pending].filter((path) =>
      graph.systems[path].requires.every((input) => available.has(input))
    )
    if (!ready.length) {
      const blocked = [...pending].map((path) => ({
        path,
        missing: graph.systems[path].requires.filter(
          (input) => !available.has(input)
        ),
      }))
      const outputs = new Set(
        [...pending].flatMap((path) => graph.systems[path].produces)
      )
      for (const { path, missing } of blocked) {
        for (const input of missing) {
          if (outputs.has(input)) continue
          const off = [...excluded].filter((p) =>
            graph.systems[p].produces.includes(input)
          )
          throw new Error(
            'Missing input for ' +
              path +
              ': ' +
              input +
              (off.length
                ? ' (disabled: ' + off.join(', ') + ')'
                : ' (declare an input or include a producer)')
          )
        }
      }
      throw new Error(
        'World dependency cycle. Blocked: ' +
          blocked
            .map((b) => b.path + ' requires ' + b.missing.join(', '))
            .join('; ')
      )
    }
    levels.push(ready)
    for (const path of ready) {
      pending.delete(path)
      for (const output of graph.systems[path].produces) available.add(output)
    }
  }
  return levels
}

/** Compose named systems without registering or executing them. */
export function defineWorldSystems<const G extends Group>(
  systems: G
): Readonly<G> {
  return Object.freeze({ ...systems })
}

/** Build the application's dependency graph. Component identity is by
 * reference, even if two addons use the same local component name. */
export function wireWorld<const G extends Group>(config: {
  inputs: readonly { name: string }[]
  systems: G
}) {
  const ids = new Map<object, string>()
  const used = new Set<string>()
  const id = (component: { name: string }) => {
    const known = ids.get(component)
    if (known !== undefined) return known
    let label = component.name
    let n = 1
    while (used.has(label)) label = component.name + '#' + ++n
    used.add(label)
    ids.set(component, label)
    return label
  }
  const inputs = Object.freeze(config.inputs.map(id))
  const systems: Record<string, Graph['systems'][string]> = Object.create(null)
  const visited = new Map<object, string>()
  function visit(group: Group, prefix: string) {
    if (!Object.keys(group).length)
      throw new Error('Empty world group: ' + prefix)
    for (const [key, item] of Object.entries(group)) {
      if (!/^[a-zA-Z_$][\w$]*$/.test(key) || key === '__proto__')
        throw new Error('Invalid world key: ' + key)
      const path = prefix + key
      if (visited.has(item))
        throw new Error(
          'Duplicate system or group: ' + path + ' and ' + visited.get(item)
        )
      visited.set(item, path)
      if (Array.isArray(item.requires) && Array.isArray(item.produces)) {
        const system = item as System
        systems[path] = Object.freeze({
          requires: Object.freeze(system.requires.map(id)),
          produces: Object.freeze(system.produces.map(id)),
        })
      } else visit(item as Group, path + '.')
    }
  }
  visit(config.systems, '')
  const graph = Object.freeze({ inputs, systems: Object.freeze(systems) })
  const levels = validateWorld(graph)
  return Object.freeze({
    systems: defineWorldSystems(config.systems),
    graph,
    levels,
  })
}
