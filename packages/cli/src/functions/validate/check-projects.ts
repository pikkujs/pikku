import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  loadProjectMeta,
  projectMeta,
  type ChecksMeta,
  type CheckServices,
  type PikkuCheck,
} from '@pikku/core/check'
import { LocalMetaService } from '@pikku/core/services/local-meta'
import { ProjectFiles } from './project-files.js'

const readConfig = (dir: string): Record<string, unknown> => {
  const file = join(dir, 'pikku.config.json')
  if (!existsSync(file)) return {}
  // Frozen all the way down: every check of the project is given the same one.
  return JSON.parse(readFileSync(file, 'utf8'), (_key, value) =>
    value && typeof value === 'object' ? Object.freeze(value) : value
  )
}

const outDir = (dir: string, config: Record<string, unknown>): string =>
  resolve(dir, typeof config.outDir === 'string' ? config.outDir : '.pikku')

/** The severities an app gave rules, by finding id. */
export const validateRules = (
  config: Readonly<Record<string, unknown>>
): Record<string, unknown> | undefined => {
  const validate = config.validate as { rules?: unknown } | undefined
  return validate?.rules && typeof validate.rules === 'object'
    ? (validate.rules as Record<string, unknown>)
    : undefined
}

/** What checks are given about each project of a run. Loaded once per project, on first use. */
export class CheckProjects {
  private loaded = new Map<string, Promise<CheckServices>>()

  services(dir: string): Promise<CheckServices> {
    let services = this.loaded.get(dir)
    if (!services) {
      services = this.load(dir)
      this.loaded.set(dir, services)
    }
    return services
  }

  private async load(dir: string): Promise<CheckServices> {
    const config = readConfig(dir)
    const generated = outDir(dir, config)
    return {
      config,
      files: new ProjectFiles(dir),
      meta: existsSync(generated)
        ? await loadProjectMeta(new LocalMetaService(generated))
        : projectMeta(),
      // On stderr: stdout is the report, which `--json` hands to a program.
      logger: {
        info: (message) => console.error(message),
        warn: (message) => console.error(message),
        debug: () => {},
      },
    }
  }

  /** The checks the project declares, as `pikku all` listed them. */
  async ownChecks(dir: string): Promise<ChecksMeta> {
    let config: Record<string, unknown>
    try {
      config = readConfig(dir)
    } catch {
      // The config's own check reports a file that cannot be read.
      return {}
    }
    const file =
      typeof config.checksMetaJsonFile === 'string'
        ? resolve(dir, config.checksMetaJsonFile)
        : join(outDir(dir, config), 'check', 'pikku-checks-meta.gen.json')
    if (!existsSync(file)) return {}
    return JSON.parse(readFileSync(file, 'utf8'))
  }

  async loadCheck(
    dir: string,
    name: string,
    file: string
  ): Promise<PikkuCheck> {
    const module = await import(pathToFileURL(join(dir, file)).href)
    if (typeof module[name]?.func !== 'function') {
      throw new Error(`${file} no longer exports it`)
    }
    return module[name]
  }
}
