import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'fs'
import { dirname, extname, join, relative } from 'path'
import semver from 'semver'
import { spawnSync } from 'node:child_process'
import { pikkuSessionlessFunc } from '#pikku/function'
import { parseOpenAPISpec } from '@pikku/openapi-parser'
import { findInstallRoot } from './update.js'
import { owningPackageDir, wireAddonFile } from './install-addon.js'
import { newAddon, parseHeaderOptions } from './new-addon.js'
import {
  installedPikkuPackages,
  isPastRange,
  peerAdvice,
  peerMismatches,
  peerMismatchLine,
} from './addon-peers.js'
import { declaredPackages, snapshotManifests } from './addon-undo.js'
import { confirmGrants, grantLines } from './addon-grants.js'
import {
  fetchOpenAPIRegistryEntry,
  isRegistryOpenAPIName,
  registryAuthMode,
} from './openapi-registry.js'
import { registryUrl } from '../../utils/remote-addon-sync.js'
import { currentCliInvocation } from '../../utils/cli-invocation.js'
import { removeAddon } from './addon-remove.js'

export type AddonSource =
  | { kind: 'spec'; spec: string }
  | { kind: 'registry'; name: string }
  | { kind: 'package'; packageName: string; version?: string }

const SPEC_EXTENSIONS = ['.yaml', '.yml', '.json']

export function discoverSpec(root: string): string | undefined {
  return SPEC_EXTENSIONS.map((ext) =>
    join(root, 'specs', `api-spec${ext}`)
  ).find((path) => existsSync(path))
}

export function addonSource(
  arg: string | undefined,
  root: string
): AddonSource | undefined {
  if (!arg) {
    const spec = discoverSpec(root)
    return spec ? { kind: 'spec', spec } : undefined
  }
  if (/^https?:\/\//.test(arg)) return { kind: 'spec', spec: arg }
  if (
    SPEC_EXTENSIONS.includes(extname(arg)) ||
    arg.startsWith('.') ||
    existsSync(join(root, arg))
  ) {
    return { kind: 'spec', spec: arg }
  }
  if (isRegistryOpenAPIName(arg)) return { kind: 'registry', name: arg }
  const at = arg.lastIndexOf('@')
  if (at > 0) {
    const version = arg.slice(at + 1)
    if (!version || semver.valid(version) !== version)
      throw new Error('Choose an exact addon version')
    return {
      kind: 'package',
      packageName: addonPackageName(arg.slice(0, at)),
      version,
    }
  }
  return { kind: 'package', packageName: addonPackageName(arg) }
}

/** A package name, optionally with an exact version or tag (`@1.2.0`, `@next`). */
const NPM_NAME =
  /^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*(@[A-Za-z0-9.+-]+)?$/

/**
 * Runs `<package manager> <command> <packages>`. On Windows the managers are
 * `.cmd` shims, which only run through a shell, so the names are checked to be
 * plain npm package names first: nothing in them reaches the shell as syntax.
 */
export function runPackageManager(
  packageManager: string,
  command: 'add' | 'remove' | 'install',
  packageNames: string[],
  cwd: string
): boolean {
  const windows = process.platform === 'win32'
  if (windows && !packageNames.every((name) => NPM_NAME.test(name))) {
    return false
  }
  return (
    spawnSync(packageManager, [command, ...packageNames], {
      cwd,
      stdio: 'inherit',
      shell: windows,
    }).status === 0
  )
}

export function addonPackageName(name: string): string {
  if (name.startsWith('@') || name.includes('addon-')) return name
  return `@pikku/addon-${name.replace(/^addon-/, '')}`
}

export function addonCamelName(packageName: string): string {
  const bare = packageName
    .replace(/^@[^/]+\//, '')
    .replace(/^(pikku-)?addon-/, '')
  return bare.replace(/[-_]([a-z0-9])/g, (_, c: string) => c.toUpperCase())
}

export interface AddonRequirements {
  secrets: string[]
  variables: string[]
  credentials: string[]
}

const metaKeys = (path: string, pick: (entry: any, key: string) => string) =>
  existsSync(path)
    ? Object.entries(
        JSON.parse(readFileSync(path, 'utf8')) as Record<string, any>
      ).map(([key, entry]) => pick(entry, key))
    : []

export function addonRequirements(
  addonDir: string
): AddonRequirements | undefined {
  const meta = join(addonDir, 'dist', '.pikku', 'addon')
  if (!existsSync(meta)) return undefined
  return {
    secrets: metaKeys(
      join(meta, 'secrets', 'pikku-secrets-meta.gen.json'),
      (entry, key) => entry.secretId ?? key
    ),
    variables: metaKeys(
      join(meta, 'variables', 'pikku-variables-meta.gen.json'),
      (entry, key) => entry.variableId ?? key
    ),
    credentials: metaKeys(
      join(meta, 'credentials', 'pikku-credentials-meta.gen.json'),
      (entry, key) => entry.name ?? key
    ),
  }
}

export function requirementLines(
  requirements: AddonRequirements | undefined
): string[] {
  if (!requirements)
    return [
      'Not built yet — build the addon to see the secrets, variables and credentials it needs.',
    ]
  const lines = [
    ...requirements.secrets.map((name) => `secret ${name}`),
    ...requirements.variables.map((name) => `variable ${name}`),
    ...requirements.credentials.map(
      (name) => `credential ${name} (each user connects their own)`
    ),
  ]
  return lines.length
    ? ['Fill these in:', ...lines.map((line) => `  ${line}`)]
    : ['Nothing to fill in.']
}

export function addonNeeds(addonDir: string): string[] {
  try {
    const uses = JSON.parse(
      readFileSync(join(addonDir, 'package.json'), 'utf8')
    )?.pikku?.uses
    return Array.isArray(uses)
      ? uses.filter((u): u is string => typeof u === 'string')
      : []
  } catch {
    return []
  }
}

function installedPackageDir(
  from: string,
  packageName: string
): string | undefined {
  for (let dir = from; ; dir = dirname(dir)) {
    const candidate = join(dir, 'node_modules', packageName)
    if (existsSync(join(candidate, 'package.json'))) return candidate
    if (dirname(dir) === dir) return undefined
  }
}

const AUTH_MODES = ['user', 'shared', 'none']

export const pikkuAddonsAdd = pikkuSessionlessFunc<
  {
    nameOrSpec?: string
    auth?: string
    name?: string
    openapiHeader?: string[]
    registry?: string
    tags?: string[]
    include?: string[]
    exclude?: string[]
    build?: boolean
    dependencies?: boolean
    dryRun?: boolean
    yes?: boolean
  },
  void
>({
  func: async ({ logger, config }, input) => {
    const root: string = config.rootDir
    const srcDir = join(config.mainPackage?.dir ?? root, 'src')
    if (config.addon || !existsSync(join(root, 'pikku.config.json'))) {
      logger.error(
        'pikku addons add runs inside a pikku app (a pikku.config.json that is not an addon)'
      )
      process.exit(1)
    }

    const source = addonSource(input.nameOrSpec, root)
    if (!source) {
      logger.error(
        'Name a published addon or an OpenAPI spec — no specs/api-spec.yaml|yml|json here to use'
      )
      process.exit(1)
    }

    if (input.auth && !AUTH_MODES.includes(input.auth)) {
      logger.error(`--auth must be user, shared or none (got "${input.auth}")`)
      process.exit(1)
    }

    if (source.kind === 'spec' || source.kind === 'registry') {
      let spec: string
      let name: string
      let auth = input.auth
      if (source.kind === 'registry') {
        const registry = input.registry ?? registryUrl(config)
        let entry
        try {
          entry = await fetchOpenAPIRegistryEntry(registry, source.name)
        } catch (error) {
          logger.error(error instanceof Error ? error.message : String(error))
          process.exit(1)
        }
        logger.info(`${entry.name} (${entry.title}) → ${entry.swaggerUrl}`)
        spec = entry.swaggerUrl
        name = input.name ?? entry.name.replaceAll(':', '.')
        if (!auth) {
          auth = registryAuthMode(entry)
          logger.info(
            `--auth ${auth}, from the registry (${entry.authType ?? 'unknown'}${entry.perUser ? ', per user' : ''}); pass --auth to change it`
          )
        }
      } else {
        spec = source.spec
        if (!auth) {
          logger.error(
            'Adding from a spec needs --auth user | shared | none: user if each user connects their own account, shared for one key behind every user, none for a public API'
          )
          process.exit(1)
        }
        name =
          input.name ??
          (
            await parseOpenAPISpec(spec, {
              headers: parseHeaderOptions(input.openapiHeader),
            })
          ).info.title
      }
      const addonDir = await newAddon(
        { logger, config },
        {
          name,
          openapi: spec,
          openapiHeader: input.openapiHeader,
          auth,
          tags: input.tags,
          include: input.include,
          exclude: input.exclude,
          install: true,
          build: input.build ?? true,
        }
      )
      for (const line of requirementLines(addonRequirements(addonDir)))
        logger.info(line)
      console.log(addonDir)
      return
    }

    const packageDir = owningPackageDir(srcDir, root) ?? root
    const { dir: installDir, packageManager } = findInstallRoot(packageDir)
    if (packageManager === 'unknown') {
      logger.error(`Could not tell which package manager owns ${packageDir}`)
      process.exit(1)
    }
    const addonsDir = existsSync(join(srcDir, 'addons'))
      ? join(srcDir, 'addons')
      : srcDir

    const wiredName = (packageName: string): string | undefined => {
      if (!existsSync(addonsDir)) return undefined
      for (const file of readdirSync(addonsDir).sort()) {
        if (!file.endsWith('.addon.ts')) continue
        const text = readFileSync(join(addonsDir, file), 'utf8')
        if (text.includes(`package: '${packageName}'`)) {
          return text.match(/name:\s*'([^']+)'/)?.[1]
        }
      }
      return undefined
    }

    const lines: string[] = []
    const addedPackages: string[] = []
    const wroteFiles: string[] = []
    const wired: { name: string; uses: Record<string, string> }[] = []
    const missing: string[] = []
    const install = (packageName: string, chain: string[]): string => {
      const already = wiredName(packageName)
      if (already) return already
      if (chain.includes(packageName)) {
        logger.error(`${[...chain, packageName].join(' -> ')} needs itself`)
        process.exit(1)
      }
      const version = chain.length === 0 ? source.version : undefined
      const spec = version ? packageName + '@' + version : packageName
      const exact = version
        ? [packageManager === 'npm' ? '--save-exact' : '--exact']
        : []
      logger.info(`${packageManager} add ${spec} (${packageDir})`)
      if (
        !runPackageManager(packageManager, 'add', [spec, ...exact], packageDir)
      ) {
        logger.error(`${packageManager} add ${packageName} failed`)
        process.exit(1)
      }
      addedPackages.push(packageName)
      const installed = installedPackageDir(packageDir, packageName)
      const uses: Record<string, string> = {}
      for (const needed of installed ? addonNeeds(installed) : []) {
        if (!input.dependencies && !wiredName(needed)) {
          missing.push(`${packageName} needs ${needed}`)
          continue
        }
        logger.info(`${packageName} needs ${needed}`)
        uses[needed] = install(needed, [...chain, packageName])
      }
      if (missing.length) return ''
      const camelName = addonCamelName(packageName)
      const wirePath = join(addonsDir, `${camelName}.addon.ts`)
      mkdirSync(addonsDir, { recursive: true })
      writeFileSync(
        wirePath,
        wireAddonFile({
          projectRoot: root,
          srcDir,
          name: camelName,
          camelName,
          pascalName: camelName,
          screamingName: camelName,
          packageName,
          addonDir: '',
          inWorkspace: false,
          mode: 'none',
          functions: {},
          uses,
        })
      )
      wroteFiles.push(wirePath)
      wired.push({ name: camelName, uses })
      logger.info(`  wrote ${relative(root, wirePath)}`)
      if (installed) {
        lines.push(
          `${packageName}:`,
          ...requirementLines(addonRequirements(installed))
        )
      }
      return camelName
    }

    if (wiredName(source.packageName)) {
      if (source.version) {
        const installed = installedPackageDir(packageDir, source.packageName)
        if (
          !installed ||
          JSON.parse(readFileSync(join(installed, 'package.json'), 'utf8'))
            .version !== source.version
        )
          throw new Error(
            'Review the existing project dependency before changing its version'
          )
      }
      logger.warn(`${source.packageName} is already wired — left as it is`)
      return
    }
    const before = installedPikkuPackages(packageDir)
    const declared = declaredPackages(packageDir)
    const restoreManifests = snapshotManifests([packageDir, installDir])
    install(source.packageName, [])
    const undo = () => {
      for (const file of wroteFiles) rmSync(file, { force: true })
      // `remove` also clears node_modules, which `install` may not; a package the
      // project had declared stays, at the version its lockfile says.
      const ours = addedPackages.filter((name) => !declared.has(name))
      const removed =
        !ours.length ||
        runPackageManager(packageManager, 'remove', ours, packageDir)
      restoreManifests()
      const restored =
        ours.length === addedPackages.length ||
        runPackageManager(packageManager, 'install', [], installDir)
      if (!removed || !restored) {
        logger.error(
          `package.json and the lockfile are back as they were, but node_modules may still hold ${addedPackages.join(', ')}. Run ${packageManager} install.`
        )
      }
    }
    if (missing.length) {
      undo()
      logger.error(
        `${missing.join('; ')}. Nothing was installed. Re-run with --dependencies to install them too.`
      )
      process.exit(1)
    }
    const mismatches = peerMismatches(packageDir, addedPackages, before)
    const blocking = mismatches.filter((mismatch) => !isPastRange(mismatch))
    if (blocking.length) {
      undo()
      logger.error(
        `${blocking.map(peerMismatchLine).join('; ')}. The app might not start, so nothing was added. ${peerAdvice(blocking)}.`
      )
      process.exit(1)
    }
    for (const mismatch of mismatches)
      logger.warn(
        `${peerMismatchLine(mismatch)}. It was made for an older Pikku and may not work.`
      )
    for (const line of lines) logger.info(line)
    const grants = grantLines(wired)
    for (const line of grants) logger.info(line)
    if (input.dryRun) {
      undo()
      logger.info(
        'Dry run: the package was installed to read what it needs, then removed again. Nothing is left in the project.'
      )
      return
    }
    const decision = await confirmGrants(grants, {
      yes: input.yes,
      interactive: !!process.stdin.isTTY && !!process.stdout.isTTY,
    })
    if (decision !== 'proceed') {
      undo()
      logger.error(
        decision === 'declined'
          ? 'Nothing was installed.'
          : 'This gives add-ons access to other add-ons. Nothing was installed. Re-run with --yes to allow it.'
      )
      process.exit(1)
    }
  },
})

export const pikkuAddonsRemove = pikkuSessionlessFunc<{ name: string }, void>({
  func: async ({ logger, config }, input) => {
    const root: string = config.rootDir
    const srcDir = join(config.mainPackage?.dir ?? root, 'src')
    if (config.addon || !existsSync(join(root, 'pikku.config.json'))) {
      logger.error(
        'pikku addons remove runs inside a pikku app (a pikku.config.json that is not an addon)'
      )
      process.exit(1)
    }
    if (!input.name) {
      logger.error(
        'Name the add-on to remove, for example: pikku addons remove stripe'
      )
      process.exit(1)
    }
    const packageDir = owningPackageDir(srcDir, root) ?? root
    const { dir: installDir, packageManager } = findInstallRoot(packageDir)
    if (packageManager === 'unknown') {
      logger.error(`Could not tell which package manager owns ${packageDir}`)
      process.exit(1)
    }
    const result = removeAddon({
      arg: input.name,
      sourceDir: srcDir,
      packageDirs: [...new Set([packageDir, root])],
      installDir,
      removeDependency: (packageName, dir) => {
        logger.info(`${packageManager} remove ${packageName} (${dir})`)
        return runPackageManager(packageManager, 'remove', [packageName], dir)
      },
      regenerate: () => {
        const cli = currentCliInvocation()
        return (
          spawnSync(cli.command, [...cli.args, 'all'], {
            cwd: root,
            stdio: 'inherit',
          }).status === 0
        )
      },
      log: (line) => logger.info(line),
    })
    if (!result.ok) {
      logger.error(result.reason)
      process.exit(1)
    }
  },
})
