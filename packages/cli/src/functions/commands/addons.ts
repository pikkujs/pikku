import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { dirname, extname, join, relative } from 'path'
import semver from 'semver'
import { spawnSync } from 'node:child_process'
import { pikkuSessionlessFunc } from '#pikku/function'
import { parseOpenAPISpec } from '@pikku/openapi-parser'
import { findInstallRoot } from './update.js'
import {
  isSealedPackage,
  sealedRefusal,
} from '../wirings/package/embedded-sealed-addons.js'
import { owningPackageDir, wireAddonFile } from './install-addon.js'
import { newAddon, parseHeaderOptions } from './new-addon.js'
import {
  installedPikkuPackages,
  isPastRange,
  peerAdvice,
  peerMismatches,
  peerMismatchLine,
} from './addon-peers.js'
import { confirmGrants, grantLines } from './addon-grants.js'
import {
  fetchOpenAPIRegistryEntry,
  isRegistryOpenAPIName,
  registryAuthMode,
} from './openapi-registry.js'
import { registryUrl } from '../../utils/remote-addon-sync.js'
import { currentCliInvocation } from '../../utils/cli-invocation.js'
import { removeAddon, wiredAddons, type WiredAddon } from './addon-remove.js'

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

const installedVersion = (
  from: string,
  packageName: string
): string | undefined => {
  const dir = installedPackageDir(from, packageName)
  return dir
    ? JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version
    : undefined
}

/** The packages a package.json lists, whatever the field. */
export const declaredPackages = (dir: string): Set<string> => {
  const path = join(dir, 'package.json')
  if (!existsSync(path)) return new Set()
  const manifest = JSON.parse(readFileSync(path, 'utf8'))
  return new Set(
    Object.keys({
      ...manifest.dependencies,
      ...manifest.devDependencies,
      ...manifest.optionalDependencies,
      ...manifest.peerDependencies,
    })
  )
}

/** The name to wire a published add-on under, or why it cannot be. */
export const nameToWire = (
  packageName: string,
  asked: string | undefined,
  wired: Pick<WiredAddon, 'name' | 'packageName'>[]
): { name: string } | { problem: string } => {
  const same = wired.filter((addon) => addon.packageName === packageName)
  if (!asked && same.length)
    return {
      problem: `${packageName} is already wired as ${same.map((addon) => addon.name).join(' and ')}. To wire it once more, give it a name of its own with --name.`,
    }
  if (asked && !/^[a-zA-Z][a-zA-Z0-9]*$/.test(asked))
    return {
      problem: `--name takes letters and digits, starting with a letter (got "${asked}")`,
    }
  const name = asked ?? addonCamelName(packageName)
  const taken = wired.find((addon) => addon.name === name)
  if (taken)
    return {
      problem: `The name ${name} is already used by ${taken.packageName}. Choose another with --name.`,
    }
  return { name }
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

    const wiredName = (packageName: string): string | undefined =>
      wiredAddons(srcDir).find((addon) => addon.packageName === packageName)
        ?.name

    const wanted = nameToWire(
      source.packageName,
      input.name,
      wiredAddons(srcDir)
    )
    if ('problem' in wanted) {
      logger.error(wanted.problem)
      process.exit(1)
    }

    const lines: string[] = []
    const declared = declaredPackages(packageDir)
    /** Installed by this command, so undoing it takes them out again. */
    const addedPackages: string[] = []
    const wiredPackages: string[] = []
    const wroteFiles: string[] = []
    const wired: { name: string; uses: Record<string, string> }[] = []
    const missing: string[] = []
    /** Takes out what this command put in, and nothing the project had. */
    const removeAdded = () => {
      for (const file of wroteFiles) rmSync(file, { force: true })
      if (
        addedPackages.length &&
        !runPackageManager(packageManager, 'remove', addedPackages, packageDir)
      ) {
        logger.error(
          `Taking ${addedPackages.join(', ')} out again failed. Run ${packageManager} remove ${addedPackages.join(' ')}.`
        )
      }
    }
    const install = (packageName: string, chain: string[]): string => {
      const asked = chain.length === 0
      const already = asked ? undefined : wiredName(packageName)
      if (already) return already
      if (chain.includes(packageName)) {
        logger.error(`${[...chain, packageName].join(' -> ')} needs itself`)
        process.exit(1)
      }
      const version = chain.length === 0 ? source.version : undefined
      if (declared.has(packageName)) {
        if (
          !installedPackageDir(packageDir, packageName) &&
          !runPackageManager(packageManager, 'install', [], installDir)
        ) {
          logger.error(`${packageManager} install failed`)
          process.exit(1)
        }
        const has = installedVersion(packageDir, packageName)
        if (version && has !== version) {
          logger.error(
            `${packageName} is already in package.json, at ${has ?? 'a version that is not installed'}. Change its version there first, then add it again.`
          )
          process.exit(1)
        }
        logger.info(
          `${packageName} is already in package.json, so it only needs wiring`
        )
      } else {
        const spec = version ? packageName + '@' + version : packageName
        const exact = version
          ? [packageManager === 'npm' ? '--save-exact' : '--exact']
          : []
        logger.info(`${packageManager} add ${spec} (${packageDir})`)
        if (
          !runPackageManager(
            packageManager,
            'add',
            [spec, ...exact],
            packageDir
          )
        ) {
          logger.error(`${packageManager} add ${packageName} failed`)
          process.exit(1)
        }
        addedPackages.push(packageName)
      }
      wiredPackages.push(packageName)
      const installed = installedPackageDir(packageDir, packageName)
      if (installed && isSealedPackage(installed)) {
        removeAdded()
        logger.error(sealedRefusal(packageName))
        process.exit(1)
      }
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
      const camelName = asked ? wanted.name : addonCamelName(packageName)
      const wirePath = join(addonsDir, `${camelName}.addon.ts`)
      if (existsSync(wirePath)) {
        removeAdded()
        logger.error(
          `${relative(root, wirePath)} already exists, so nothing was added. Choose another name with --name.`
        )
        process.exit(1)
      }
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

    const before = installedPikkuPackages(packageDir)
    install(source.packageName, [])
    if (missing.length) {
      removeAdded()
      logger.error(
        `${missing.join('; ')}. Nothing was installed. Re-run with --dependencies to install them too.`
      )
      process.exit(1)
    }
    const mismatches = peerMismatches(packageDir, wiredPackages, before)
    const blocking = mismatches.filter((mismatch) => !isPastRange(mismatch))
    if (blocking.length) {
      removeAdded()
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
      removeAdded()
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
      removeAdded()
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
