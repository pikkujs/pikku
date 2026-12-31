import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { validateWorld } from '@pikku/core/primitive'
import type { PrimitiveMetadata, Declaration } from './manifest.js'

type Ref = Declaration['system']['requires'][number]
type Catalog = NonNullable<PrimitiveMetadata['worldSystems']>
type Members = Catalog[string]
type Lookup = (specifier: string) => { worldSystems?: Catalog } | undefined
const clean = (path: string) => path.replace(/\.[cm]?[jt]sx?$/, '')

// The file an ES import of this export loads: `import`, else `default`, either of
// which may hold conditions of its own.
function importTarget(spec: unknown): string | undefined {
  if (typeof spec === 'string') return spec
  if (!object(spec)) return
  return importTarget(spec.import) ?? importTarget(spec.default)
}

// A public subpath and the source module it exports must refer to the same
// component. Leave private bindings qualified by owner and source module.
function worldBindings(dir: string) {
  const pkg = join(dir, 'package.json')
  const { name, exports } = existsSync(pkg)
    ? JSON.parse(readFileSync(pkg, 'utf8'))
    : {}
  const modules = new Map<string, string>()
  if (name && exports && typeof exports === 'object') {
    for (const [key, spec] of Object.entries(exports)) {
      const target = importTarget(spec)
      if (!target || key.includes('*')) continue
      modules.set(
        clean(target.replace(/^\.\/(dist\/)?/, '')),
        key === '.' ? name : name + key.slice(1)
      )
    }
  }
  return (ref: Ref) => {
    if (!('owner' in ref)) return ref.module + '#' + ref.export
    const path = clean(ref.module)
    const local = ref.owner + ':' + path
    if ('local' in ref) return local + '#local:' + ref.local
    const publicPath = ref.owner === name ? modules.get(path) : undefined
    return (publicPath ?? local) + '#' + ref.export
  }
}

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function reference(value: unknown): value is Ref {
  return (
    object(value) &&
    typeof value.module === 'string' &&
    (typeof value.export === 'string' || typeof value.local === 'string')
  )
}

export function worldInspector() {
  const packages = new Map<string, ReturnType<typeof worldBindings>>()
  const leaves = new Map<string, Members>()
  const groups = new Map<string, Record<string, string>>()
  const published = new Set<string>()
  let root:
    | { inputs: string[]; systems: Record<string, string>; file: string }
    | undefined

  function file(dir: string, fileName: string, lookup: Lookup) {
    const key = packages.get(dir) ?? worldBindings(dir)
    packages.set(dir, key)
    const bindings = (value: unknown) => {
      if (!Array.isArray(value) || !value.every(reference))
        throw new Error('Expected an array of component references')
      return value.map(key)
    }
    function members(
      value: unknown,
      prefix = '',
      result: Record<string, string> = Object.create(null)
    ) {
      if (!object(value) || !Object.keys(value).length)
        throw new Error('Expected a non-empty world system map')
      for (const [label, child] of Object.entries(value)) {
        if (!/^[a-zA-Z_$][\w$]*$/.test(label) || label === '__proto__')
          throw new Error('Invalid world key: ' + label)
        const path = prefix + label
        if (!reference(child)) {
          members(child, path + '.', result)
          continue
        }
        const id = key(child)
        if (!('owner' in child)) {
          const external = lookup(child.module)?.worldSystems?.[id]
          if (!external)
            throw new Error(
              'Unknown addon system or group: ' +
                id +
                ' (rebuild the addon, and give the module exactly one package export of its own, not a wildcard)'
            )
          leaves.set(id, external)
        }
        result[path] = id
      }
      return result
    }
    return {
      system(ref: Ref, system: Declaration['system']) {
        const id = key(ref)
        const { title, description } = system
        leaves.set(id, {
          '': {
            id,
            ...(title && { title }),
            ...(description && { description }),
            requires: bindings(system.requires),
            produces: bindings(system.produces),
          },
        })
        if (!id.includes(':')) published.add(id)
      },
      group(ref: Ref, value: unknown) {
        const id = key(ref)
        if (groups.has(id)) throw new Error('Duplicate system group: ' + id)
        groups.set(id, members(value))
        published.add(id)
      },
      wire(value: unknown) {
        if (root)
          throw new Error(
            'Only one wireWorld is allowed. Already wired in ' + root.file
          )
        if (
          !object(value) ||
          Object.keys(value).some((k) => k !== 'systems' && k !== 'inputs')
        )
          throw new Error('Expected wireWorld({ inputs, systems })')
        root = {
          file: fileName,
          inputs: bindings(value.inputs),
          systems: members(value.systems),
        }
      },
    }
  }

  function expand(
    map: Record<string, string>,
    stack = new Set<string>()
  ): Members {
    const result: Members = Object.create(null)
    const seen = new Map<string, string>()
    for (const [path, id] of Object.entries(map)) {
      if (stack.has(id)) throw new Error('Cyclic system group: ' + id)
      let resolved = leaves.get(id)
      if (!resolved) {
        const nested = groups.get(id)
        if (!nested)
          throw new Error(
            'Unknown world system or group at ' +
              path +
              ': ' +
              id +
              (id.includes('#local:') ? ' (export the system)' : '')
          )
        resolved = expand(nested, new Set([...stack, id]))
        leaves.set(id, resolved)
      }
      for (const [suffix, leaf] of Object.entries(resolved)) {
        const name = suffix ? path + '.' + suffix : path
        const first = seen.get(leaf.id)
        if (first)
          throw new Error('Duplicate system: ' + name + ' and ' + first)
        seen.set(leaf.id, name)
        result[name] = leaf
      }
    }
    return result
  }

  function finish() {
    const worldSystems: Catalog = Object.create(null)
    for (const id of published) {
      if (groups.has(id)) leaves.set(id, expand(groups.get(id)!, new Set([id])))
      worldSystems[id] = leaves.get(id)!
    }
    const meta: Pick<PrimitiveMetadata, 'worldSystems' | 'world'> = {}
    if (published.size) meta.worldSystems = worldSystems
    if (root) {
      const graph = { inputs: root.inputs, systems: expand(root.systems) }
      try {
        meta.world = { ...graph, levels: validateWorld(graph) }
      } catch (error) {
        throw new Error(
          'wireWorld in ' + root.file + ': ' + (error as Error).message,
          { cause: error }
        )
      }
    }
    return meta
  }
  return { file, finish }
}
