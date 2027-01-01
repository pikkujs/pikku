import { worldInspector } from './worlds.js'
import { existsSync, readFileSync } from 'node:fs'
import { relative } from 'node:path'
import { Lang, parse } from '@ast-grep/napi'
import { addonResolutionDirs } from '../utils/addon-resolution.js'
import { loadDefinitions, type PrimitivePackage } from './load.js'
import {
  instantiate,
  primitive,
  system,
  type PrimitiveMetadata,
} from './manifest.js'

import {
  children,
  read,
  imports,
  sourceBindings,
  worldMembers,
  type Ref,
} from './bindings.js'

const CORE = '@pikku/core/primitive'
type Definitions = PrimitiveMetadata['primitives']
export function inspectPrimitives(
  rootDir: string,
  files: string[]
): PrimitiveMetadata | undefined {
  const cache = new Map<string, PrimitivePackage | undefined>()
  const composition = worldInspector()
  const primitives: Definitions = Object.create(null)
  const declarations: PrimitiveMetadata['declarations'] = Object.create(null)
  const registrations: NonNullable<PrimitiveMetadata['registrations']> =
    Object.create(null)
  const worlds: NonNullable<PrimitiveMetadata['worlds']> = Object.create(null)
  for (const file of new Set(files)) {
    if (file.endsWith('.d.ts') || !existsSync(file)) continue
    const source = readFileSync(file, 'utf8')
    if (!source.includes('import')) continue
    const local = relative(rootDir, file).replaceAll('\\', '/')
    try {
      const dirs = addonResolutionDirs(rootDir, file)
      const dir = dirs[0]
      const lookup = (specifier: string) => {
        const pkg = specifier.match(
          /^((?:@[\w.-]+\/)?[\w-][\w.-]*)(?:\/|$)/
        )?.[1]
        if (!pkg) return
        const key = dir + '\0' + pkg
        if (!cache.has(key)) cache.set(key, loadDefinitions(dirs, pkg))
        const defs = cache.get(key)
        if (defs)
          return {
            defs: defs.primitives,
            worldSystems: defs.worldSystems,
            subpath:
              specifier === pkg ? undefined : '.' + specifier.slice(pkg.length),
          }
      }
      // Only parse files that import a package publishing primitive metadata.
      if (
        !source.includes(CORE) &&
        !Array.from(source.matchAll(/\bfrom\s*['"]([^'"]+)['"]/g)).some((m) =>
          lookup(m[1])
        )
      )
        continue
      const root = parse(
        file.endsWith('.tsx') ? Lang.Tsx : Lang.TypeScript,
        source
      ).root()
      const names = imports(root)
      const ref = sourceBindings(root, names, dir, file)
      const world = composition.file(dir, local, lookup)
      const localSystems = new Set<string>()
      for (const statement of children(root)) {
        if (statement.kind() === 'expression_statement') {
          const call = children(statement)[0]
          const origin = names.get(call?.field('function')?.text() ?? '')
          if (
            call?.kind() === 'call_expression' &&
            origin?.module === CORE &&
            origin.export === 'wireWorld'
          ) {
            const args = children(call.field('arguments')!)
            if (args.length !== 1)
              throw new Error('Expected one wireWorld configuration')
            world.wire(read(args[0], ref))
          }
          continue
        }
        const exported = statement.kind() === 'export_statement'
        const declaration = exported
          ? statement.field('declaration')
          : statement
        if (declaration?.kind() !== 'lexical_declaration') continue
        for (const variable of children(declaration)) {
          const call = variable.field('value')
          if (call?.kind() !== 'call_expression') continue
          const origin = names.get(call.field('function')?.text() ?? '')
          if (!origin) continue
          if (origin.module === CORE && origin.export === 'wireWorld') {
            const args = children(call.field('arguments')!)
            if (args.length !== 1)
              throw new Error('Expected one wireWorld configuration')
            world.wire(read(args[0], ref))
            continue
          }
          const isGroup =
            origin.module === CORE && origin.export === 'defineWorldSystems'
          if (!exported && !isGroup) continue
          const isFactory =
            origin.module === CORE && origin.export === 'definePrimitive'
          const isSystem =
            origin.module === CORE && origin.export === 'defineSystem'
          const isWorld =
            origin.module === CORE && origin.export === 'defineWorld'
          const addon = lookup(origin.module)
          const definition =
            addon && Object.hasOwn(addon.defs, origin.export)
              ? addon.defs[origin.export]
              : undefined
          if (
            !isFactory &&
            !isSystem &&
            !isWorld &&
            !isGroup &&
            (!definition || definition.subpath !== addon?.subpath)
          )
            continue
          const id = variable.field('name')?.text()
          if (
            !id ||
            variable.field('name')?.kind() !== 'identifier' ||
            id === '__proto__' ||
            Object.hasOwn(registrations, id) ||
            (!isGroup &&
              Object.hasOwn(
                isFactory ? primitives : isWorld ? worlds : declarations,
                id
              ))
          )
            throw new Error(`Invalid or duplicate primitive export ${id}`)
          const args = children(call.field('arguments')!)
          if (args.length !== 1 || args[0].kind() !== 'object')
            throw new Error(`Expected a static object for ${id}`)
          if (
            isFactory &&
            children(args[0]).some(
              (p) =>
                p.field('key')?.text() === 'schema' &&
                p.field('value')?.kind() !== 'identifier'
            )
          ) {
            throw new Error(
              `${id}.schema must reference a named schema. Declare it first with const Config = z.object(...) and use schema: Config`
            )
          }
          if (isGroup) {
            world.group(ref(id), read(args[0], ref))
            continue
          }
          if (isWorld) {
            worlds[id] = { systems: worldMembers(args[0], id, localSystems) }
            continue
          }
          const config = read(args[0], ref) as Record<string, unknown>
          if (isFactory) {
            if (Object.hasOwn(config, 'register')) {
              primitives[id] = primitive.parse(config)
              continue
            }
            const target = config.extends as Ref | undefined
            if (target?.module !== CORE || target.export !== 'defineSystem')
              throw new Error('Expected defineSystem from ' + CORE)
            primitives[id] = primitive.parse({
              ...config,
              extends: target.export,
            })
          } else if (isSystem) {
            declarations[id] = {
              kind: 'system',
              origin,
              config,
              system: system.parse(config),
            }
          } else if (definition) {
            if ('register' in definition) {
              const name = config.name
              if (typeof name !== 'string' || !name.trim())
                throw new Error(`Expected a literal name for ${id}`)
              if (
                Object.values(registrations).some(
                  (r) =>
                    r.origin.module === origin.module &&
                    r.origin.export === origin.export &&
                    r.config.name === name
                )
              )
                throw new Error(
                  `Duplicate registration ${origin.export}: ${name}`
                )
              registrations[id] = {
                kind: definition.kind,
                origin,
                file: local,
                config: { ...config, name },
              }
              continue
            }
            declarations[id] = instantiate(origin, definition, config)
          }
          if (!isFactory) {
            localSystems.add(id)
            world.system(ref(id), declarations[id].system)
          }
        }
      }
    } catch (error) {
      throw new Error(
        `Primitive declaration in ${local}: ${(error as Error).message}`,
        { cause: error }
      )
    }
  }
  const composed = composition.finish()
  const hasWorlds = Object.keys(worlds).length > 0
  if (
    Object.keys(primitives).length ||
    Object.keys(declarations).length ||
    Object.keys(registrations).length ||
    hasWorlds ||
    composed.worldSystems ||
    composed.world
  )
    return {
      version: 1,
      primitives,
      declarations,
      ...(Object.keys(registrations).length && { registrations }),
      ...composed,
      ...(hasWorlds && { worlds }),
    }
}
