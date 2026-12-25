import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  loadProjectMeta,
  projectMeta,
  type ChecksMeta,
  type CheckServices,
  type PikkuCheck,
} from '@pikku/core/check'
import { LocalMetaService } from '@pikku/core/services/local-meta'
import { findMainEntry } from '../../utils/project-packages.js'
import { ProjectFiles } from './project-files.js'

const readConfig = (dir: string): Record<string, unknown> => {
  const file = join(dir, 'pikku.config.json')
  if (!existsSync(file)) return {}
  // Frozen all the way down: every check of the project is given the same one.
  return JSON.parse(readFileSync(file, 'utf8'), (_key, value) =>
    value && typeof value === 'object' ? Object.freeze(value) : value
  )
}

/** Where `pikku all` writes for a project: in its main package when it has one. */
const generatedDir = (dir: string): string =>
  join(dir, findMainEntry(dir) ?? '.', '.pikku')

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
  private loaded = new Map<string, Promise<CheckServices>>()

  services(dir: string): Promise<CheckServices> {
    let services = this.loaded.get(dir)
    if (!services) {
      services = this.load(dir)
      this.loaded.set(dir, services)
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
  private async load(dir: string): Promise<CheckServices> {
    const generated = generatedDir(dir)
    const config = await attempt(() => readConfig(dir))
    const meta = await attempt(async () => {
      if (!existsSync(generated)) return projectMeta()
      try {
        return await loadProjectMeta(new LocalMetaService(generated))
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
    return join(generatedDir(dir), 'check', 'pikku-checks-meta.gen.json')
  }

  ownChecks(dir: string): ChecksMeta {
    const file = this.listFile(dir)
    if (!existsSync(file)) return {}
    return JSON.parse(readFileSync(file, 'utf8'))
  }

  async loadCheck(
    dir: string,
    name: string,
    file: string
  ): Promise<PikkuCheck> {
    const path = join(dir, file)
    // The time it changed, so a process that stays up runs the current one.
    const { mtimeMs } = statSync(path)
    const module = await import(`${pathToFileURL(path).href}?mtime=${mtimeMs}`)
    if (typeof module[name]?.func !== 'function') {
      throw new Error(`${file} no longer exports it`)
    }
    return module[name]
  }
}
