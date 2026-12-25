import { existsSync, readFileSync } from 'node:fs'
import { relative } from 'node:path'
import { Lang, parse } from '@ast-grep/napi'
import {
  addonResolutionDirs,
  createAddonResolver,
} from '../utils/addon-resolution.js'
import { PRIMITIVE_FILE } from './path.js'
import {
  instantiate,
  manifest,
  primitive,
  type PrimitiveMetadata,
} from './manifest.js'

import {
  children,
  read,
  imports,
  sourceBindings,
  type Ref,
} from './bindings.js'

const CORE = '@pikku/core/primitive'
type Definitions = PrimitiveMetadata['primitives']
function loadDefinitions(dirs: string[], pkg: string): Definitions | undefined {
  let path: string
  try {
    path = createAddonResolver(dirs).resolve(`${pkg}/.pikku/${PRIMITIVE_FILE}`)
  } catch (error) {
    if (
      ['MODULE_NOT_FOUND', 'ERR_PACKAGE_PATH_NOT_EXPORTED'].includes(
        (error as NodeJS.ErrnoException).code ?? ''
      )
    )
      return
    throw error
  }
  const { primitives } = manifest.parse(JSON.parse(readFileSync(path, 'utf8')))
  if (Object.keys(primitives).length) return primitives
}

export function inspectPrimitives(
  rootDir: string,
  files: string[]
): PrimitiveMetadata | undefined {
  const cache = new Map<string, Definitions | undefined>()
  const primitives: Definitions = Object.create(null)
  const declarations: PrimitiveMetadata['declarations'] = Object.create(null)
  for (const file of new Set(files)) {
    if (file.endsWith('.d.ts') || !existsSync(file)) continue
    const source = readFileSync(file, 'utf8')
    if (!source.includes('export') || !source.includes('import')) continue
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
            defs,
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
      for (const statement of children(root)) {
        if (statement.kind() !== 'export_statement') continue
        const declaration = statement.field('declaration')
        if (declaration?.kind() !== 'lexical_declaration') continue
        for (const variable of children(declaration)) {
          const call = variable.field('value')
          if (call?.kind() !== 'call_expression') continue
          const origin = names.get(call.field('function')?.text() ?? '')
          if (!origin) continue
          const isFactory =
            origin.module === CORE && origin.export === 'definePrimitive'
          const addon = lookup(origin.module)
          const definition =
            addon && Object.hasOwn(addon.defs, origin.export)
              ? addon.defs[origin.export]
              : undefined
          if (
            !isFactory &&
            (!definition || definition.subpath !== addon?.subpath)
          )
            continue
          const id = variable.field('name')?.text()
          if (
            !id ||
            variable.field('name')?.kind() !== 'identifier' ||
            id === '__proto__' ||
            Object.hasOwn(isFactory ? primitives : declarations, id)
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
          const config = read(args[0], ref) as Record<string, unknown>
          if (isFactory) {
            const target = config.extends as Ref | undefined
            if (target?.module !== CORE || target.export !== 'defineSystem')
              throw new Error('Expected defineSystem from ' + CORE)
            primitives[id] = primitive.parse({
              ...config,
              extends: target.export,
            })
          } else if (definition) {
            declarations[id] = instantiate(origin, definition, config)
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
  if (Object.keys(primitives).length || Object.keys(declarations).length)
    return { version: 1, primitives, declarations }
}
