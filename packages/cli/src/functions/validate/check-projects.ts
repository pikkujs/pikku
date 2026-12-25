import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { isolatedCheck, type IsolatedCheck } from './isolated-check.js'
import type { CheckData, CheckServices, PikkuCheck } from '@pikku/core/check'
import { LocalMetaService } from '@pikku/core/services/local-meta'
import {
  CHECK_TIMEOUT_MS,
  loadProjectMeta,
  projectMeta,
  runCheck,
  withinTime,
} from '../../checks/index.js'
import {
  CHECKS_FILE,
  CHECK_ADDONS_FILE,
  INCOMPLETE_FILE,
  findProjectChecks,
  installedChecks,
  type CheckAddons,
  type ChecksMeta,
} from '../wirings/checks/read-checks.js'
import { DEFAULT_IGNORE_FILES } from '../../utils/pikku-cli-config.js'
import {
  findMainEntry,
  projectSourceDirs,
} from '../../utils/project-packages.js'
import { ProjectFiles } from './project-files.js'
import type { ValidateFinding } from './virtual-user-checks.js'

export type LoadedCheck = PikkuCheck | IsolatedCheck

const readConfig = (dir: string): Record<string, unknown> => {
  const file = join(dir, 'pikku.config.json')
  if (!existsSync(file)) return {}
  try {
    // Frozen all the way down: every check of the project is given the same one.
    return JSON.parse(readFileSync(file, 'utf8'), (_key, value) =>
      value && typeof value === 'object' ? Object.freeze(value) : value
    )
  } catch (error) {
    throw new UnreadableConfigError(
      `pikku.config.json cannot be read: ${error instanceof Error ? error.message : String(error)}`
    )
  }
}

/** Where `pikku all` writes for a project: in its main package when it has one. */
const projectOutput = (dir: string): string => {
  let root = dir
  try {
    const { rootDir } = readConfig(dir)
    if (typeof rootDir === 'string') root = resolve(dir, rootDir)
  } catch (error) {
    // The config check reports unreadable files.
    if (!(error instanceof UnreadableConfigError)) throw error
  }
  const main = findMainEntry(root)
  return join(main ? resolve(root, main) : dir, '.pikku')
}

/** Where it writes for one package, which for an add-on is a folder further down. */
const packageOutput = (dir: string): string => {
  const addon = join(dir, '.pikku', 'addon')
  return existsSync(join(addon, 'function')) ? addon : join(dir, '.pikku')
}

/** A `pikku.config.json` that is not JSON. */
export class UnreadableConfigError extends Error {}

const attempt = async <T>(work: () => T | Promise<T>): Promise<() => T> => {
  try {
    const value = await work()
    return () => value
  } catch (error) {
    return () => {
      throw error
    }
  }
}

/** What checks are given about each project of a run. Loaded once per project, on first use. */
export class CheckProjects {
  private manifests = new Map<string, string | undefined>()
  private loaded = new Map<string, Promise<CheckServices>>()

  /** A check on each package is given the package's own meta, any other the project's. */
  services(
    dir: string,
    scope: PikkuCheck['scope'] = 'project'
  ): Promise<CheckServices> {
    const generated =
      scope === 'package' ? packageOutput(dir) : projectOutput(dir)
    const key = `${dir}\n${generated}`
    let services = this.loaded.get(key)
    if (!services) {
      services = this.load(dir, generated)
      this.loaded.set(key, services)
    }
    return services
  }

  /** The severities the project gave rules, by finding id. */
  rules(dir: string): Record<string, unknown> | undefined {
    try {
      const { validate } = readConfig(dir) as {
        validate?: { rules?: Record<string, unknown> }
      }
      return validate?.rules
    } catch {
      // The config's own check reports a file that cannot be read.
      return undefined
    }
  }

  /**
   * What cannot be read fails the check that asks for it, and no other: most
   * never look at the generated meta.
   */
  private async load(dir: string, generated: string): Promise<CheckServices> {
    const config = await attempt(() => readConfig(dir))
    const meta = await attempt(async () => {
      if (!existsSync(generated)) return projectMeta()
      try {
        return await loadProjectMeta(
          new LocalMetaService(generated, { strict: true })
        )
      } catch (error) {
        throw new Error(
          `what \`pikku all\` generated in ${generated} cannot be read, so run it again (${error instanceof Error ? error.message : String(error)})`
        )
      }
    })
    return {
      get config() {
        return config()
      },
      get meta() {
        return meta()
      },
      files: new ProjectFiles(dir),
      // On stderr: stdout is the report, which `--json` hands to a program.
      logger: {
        info: (message) => console.error(message),
        warn: (message) => console.error(message),
        debug: () => {},
      },
    }
  }

  /** Where `pikku all` lists the checks the project declares. */
  listFile(dir: string): string {
    return join(projectOutput(dir), CHECKS_FILE)
  }

  /** The checks the project declares, and those of the add-ons it wires. */
  declared(dir: string): ChecksMeta {
    const file = this.listFile(dir)
    const raw = existsSync(file) ? readFileSync(file, 'utf8') : undefined
    const listed = raw === undefined ? {} : JSON.parse(raw)
    this.manifests.set(dir, raw)
    return listed
  }

  /**
   * Why the list cannot be trusted: `pikku all` did not finish, or checks are
   * declared that it does not have.
   */
  async outOfDate(dir: string): Promise<string | undefined> {
    if (existsSync(join(projectOutput(dir), INCOMPLETE_FILE))) {
      return 'The last `pikku all` did not finish'
    }
    const config = readConfig(dir) as {
      rootDir?: string
      ignoreFiles?: string[]
    }
    const rootDir = resolve(dir, config.rootDir ?? '.')
    const { found, problems } = await findProjectChecks({
      rootDir,
      configDir: dir,
      sourceDirs: projectSourceDirs(rootDir),
      ignoreFiles: config.ignoreFiles ?? DEFAULT_IGNORE_FILES,
    })
    if (problems.length)
      return problems
        .map(({ file, message }) => `${message} (${file})`)
        .join('\n')
    const addonsFile = join(projectOutput(dir), CHECK_ADDONS_FILE)
    if (existsSync(addonsFile)) {
      const addons: CheckAddons = JSON.parse(readFileSync(addonsFile, 'utf8'))
      Object.assign(
        found,
        await installedChecks(
          { rootDir, configDir: dir },
          addons.map(([name, { package: pkg, file }]) => [
            name,
            { package: pkg, file: file && resolve(dir, file) },
          ])
        )
      )
    }
    // Validate exactly the list captured by declaredChecks, even when the
    // generator completed an entire pass during discovery.
    const file = this.listFile(dir)
    const raw = existsSync(file) ? readFileSync(file, 'utf8') : undefined
    if (
      existsSync(join(projectOutput(dir), INCOMPLETE_FILE)) ||
      (this.manifests.has(dir) && raw !== this.manifests.get(dir))
    ) {
      return 'The list of checks changed during validation, run validation again'
    }
    let listed: ChecksMeta
    try {
      listed = raw === undefined ? {} : JSON.parse(raw)
    } catch {
      // Said by the entry that reads the list to run it.
      return
    }
    const missing = Object.keys(found).filter(
      (name) =>
        listed[name]?.file !== found[name]!.file ||
        listed[name]?.title !== found[name]!.title
    )
    if (missing.length > 0) {
      return `The list of checks is out of date: ${missing.join(', ')}`
    }
  }

  /** The module a listed check is in. An installed add-on's is the compiled one. */
  private moduleOf(dir: string, { file, addon }: ChecksMeta[string]): string {
    if (!addon) return join(dir, file)
    const installed = join(dir, addon.dir)
    if (!existsSync(installed)) {
      throw new Error(
        `${addon.package} is no longer in ${addon.dir}, so run \`pikku all\` again`
      )
    }
    const compiled = join(installed, addon.built, file.replace(/\.ts$/, '.js'))
    return existsSync(compiled) ? compiled : join(installed, file)
  }

  async loadCheck(
    dir: string,
    name: string,
    listed: ChecksMeta[string],
    timeoutMs = CHECK_TIMEOUT_MS
  ): Promise<IsolatedCheck> {
    return isolatedCheck(this.moduleOf(dir, listed), name, timeoutMs)
  }

  async applies(
    check: LoadedCheck,
    dir: string,
    data: CheckData = {}
  ): Promise<boolean> {
    if (!check.applies) return true
    if ('run' in check) return check.applies(dir, data)
    const { applies, scope } = check
    const services = await this.services(dir, scope)
    return withinTime((async () => applies(services, data))())
  }

  /** Runs a check on a folder, and gives its findings as `pikku validate` reports them. */
  async run(
    check: LoadedCheck,
    dir: string,
    data: CheckData = {}
  ): Promise<ValidateFinding[]> {
    const found =
      'run' in check
        ? await check.run(dir, data)
        : await runCheck(check, await this.services(dir, check.scope), data)
    return found.map(({ fix, path, ...finding }) => ({
      ...finding,
      path: path ? resolve(dir, path) : dir,
      fixHint: fix,
    }))
  }
}
