import { existsSync, lstatSync, readFileSync } from 'node:fs'
import { join, matchesGlob, resolve } from 'node:path'
import type { PikkuCLIInput } from '../../types/config.js'
import { backendTemplate, runtimeDependencies } from './backend-template.js'
import {
  checkPendingSetup,
  commitSetup,
  type SetupEdit,
} from './commit-setup.js'
import { normalizeEnvironments } from './normalize-environments.js'
import { PikkuCLIConfigError } from './pikku-cli-config-error.js'
import { CONFIG_FILE, findMainEntry } from './project-packages.js'

const FUNCTIONS = 'packages/functions'
const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n'

function createFunctions(root: string, config: PikkuCLIInput, port: number) {
  if (
    resolve(root, config.rootDir ?? '.') !== resolve(root) ||
    findMainEntry(root)
  ) {
    throw new PikkuCLIConfigError(
      'The first backend requires rootDir "." and no existing main package. Reuse an existing main by configuring backends in pikku.config.json manually.'
    )
  }
  if (config.db?.engine && config.db.engine !== 'sqlite') {
    throw new PikkuCLIConfigError(
      'The starter backend requires SQLite. Keep the existing database configuration and add this backend manually.'
    )
  }
  const dir = join(root, FUNCTIONS)
  if (
    lstatSync(join(root, 'packages'), {
      throwIfNoEntry: false,
    })?.isSymbolicLink() ||
    existsSync(dir)
  ) {
    throw new PikkuCLIConfigError(
      'Cannot create packages/functions without overwriting existing files or following a symlink.'
    )
  }

  const manifestPath = join(root, 'package.json')
  const original = readFileSync(manifestPath, 'utf8')
  const manifest = JSON.parse(original)
  manifest.workspaces ??= []
  const patterns: string[] = Array.isArray(manifest.workspaces)
    ? manifest.workspaces
    : manifest.workspaces.packages
  if (
    !Array.isArray(patterns) ||
    patterns.some(
      (p) => p.startsWith('!') && matchesGlob(FUNCTIONS, p.slice(1))
    )
  ) {
    throw new PikkuCLIConfigError(
      'The project workspaces must allow packages/functions.'
    )
  }
  if (!patterns.some((p) => matchesGlob(FUNCTIONS, p))) patterns.push(FUNCTIONS)
  manifest.dependencies ??= {}
  for (const [name, version] of Object.entries({
    ...runtimeDependencies(),
    '@pikku/bun-server': '^0.12.20',
    '@pikku/kysely-bun-sqlite': '^0.12.12',
  })) {
    if (!manifest.devDependencies?.[name])
      manifest.dependencies[name] ??= version
  }

  if (
    config.packageMappings?.[FUNCTIONS] &&
    config.packageMappings[FUNCTIONS] !== '@project/functions'
  ) {
    throw new PikkuCLIConfigError(
      'Resolve the existing packages/functions package mapping before adding this backend.'
    )
  }
  config.tsconfig = './packages/functions/tsconfig.json'
  config.packageMappings ??= {}
  config.packageMappings[FUNCTIONS] = '@project/functions'
  config.db = { ...config.db, engine: 'sqlite' }
  config.scaffold ??= {}
  config.scaffold.pikkuDir ??= 'packages/functions/src/scaffold'

  const edits: SetupEdit[] = Object.entries(backendTemplate(port)).map(
    ([file, value]) => ({
      path: join(dir, file),
      after: typeof value === 'string' ? value : json(value),
    })
  )
  // The runtime and migration commands both derive dev.db from runtimeDir
  // when this migrations directory exists, including on a fresh checkout.
  const migrations = join(root, 'db/sqlite')
  if (!existsSync(migrations)) {
    if (
      lstatSync(join(root, 'db'), { throwIfNoEntry: false })?.isSymbolicLink()
    )
      throw new PikkuCLIConfigError(
        'Cannot create db/sqlite through a symlink.'
      )
    edits.push({ path: join(migrations, '.gitkeep'), after: '' })
  }
  edits.push({ path: manifestPath, before: original, after: json(manifest) })
  return edits
}

/** Additional servers compile the very same functions. Never copy a second main package. */
export function addBackend(root: string, name: string) {
  if (!/^[a-z][a-z0-9-]{0,38}$/.test(name) || name in Object.prototype) {
    throw new PikkuCLIConfigError(
      'Use a lowercase backend name starting with a letter, followed by letters, digits or hyphens (39 characters max).'
    )
  }
  const path = join(root, CONFIG_FILE)
  checkPendingSetup(root)
  const original = readFileSync(path, 'utf8')
  const config: PikkuCLIInput = JSON.parse(original)
  if (config.addon || config.main)
    throw new PikkuCLIConfigError('Add backends at the project root.')
  const backends = (config.backends ??= {})
  if (Object.hasOwn(backends, name)) return { created: false }
  if (Object.hasOwn(config.frontends ?? {}, name))
    throw new PikkuCLIConfigError(`A frontend named ${name} already exists.`)

  const ports = new Set<number>()
  for (const [key, backend] of Object.entries(backends)) {
    if (!backend.dev?.port)
      throw new PikkuCLIConfigError(
        `Set backends.${key}.dev.port before adding another backend.`
      )
    ports.add(backend.dev.port)
  }
  const first = ports.size === 0
  for (const frontend of Object.values(config.frontends ?? {})) {
    if (frontend.dev?.port) ports.add(frontend.dev.port)
  }
  let port = 3000
  while (ports.has(port)) port++
  // A second process must not silently serve every existing route.
  backends[name] = { filter: first ? {} : { tags: [name] }, dev: { port } }
  if (first) {
    for (const [env, entry] of Object.entries(config.environments ?? {})) {
      if (Object.keys(entry.backends ?? {}).length) continue
      if (entry.production || env !== 'local') {
        throw new PikkuCLIConfigError(
          `Specify a deployment URL for environments.${env}.backends.${name} when adding this backend manually. Setup cannot infer a remote URL.`
        )
      }
      entry.backends = { [name]: {} }
    }
  }
  normalizeEnvironments(config, path)
  const edits = first ? createFunctions(root, config, port) : []
  edits.push({ path, before: original, after: json(config) })
  commitSetup(root, edits)
  return { created: true, first, port }
}
