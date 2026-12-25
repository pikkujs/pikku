import { existsSync } from 'node:fs'
import { cp, mkdir, readdir, rm } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { readTsconfigOutDir } from '../../inspector-helpers.js'
import { pikkuSessionlessFunc } from '#pikku/function'
import { checkAddonSql } from '../db/addon-sql.js'
import { findSourceFiles } from '../../utils/find-source-files.js'

/**
 * Carry into the build output the files `tsc` compiles around but never emits.
 *
 * `tsc` turns the generated `.ts` under the pikku out dir into JavaScript, so
 * that half arrives on its own. Two kinds of file do not:
 *
 *  - the `*.gen.json` meta pikku writes beside them. `resolveJsonModule` lets
 *    TypeScript *read* a json, it never copies one to `outDir`, and the meta is
 *    read off disk at runtime — `MetaService` opens it by path — so a package
 *    that ships only tsc's output answers every meta lookup with nothing.
 *  - a hand-authored `.d.ts` such as `types/application-types.d.ts`. A
 *    declaration file is an input, and `declaration: true` does not re-emit it.
 *
 * Packages used to do this with `cp -r .pikku types dist/`, which also dumped
 * every `.ts` source into the published output and needed a POSIX shell.
 */
export type DistCopy = { from: string; to: string }

/**
 * `tsc` compiles a `.ts` and emits it. Everything else it either reads without
 * emitting — a `.d.ts` is an input, `declaration: true` does not re-emit one —
 * or ignores entirely, like the generated json.
 */
const tscEmitsIt = (file: string) =>
  file.endsWith('.ts') && !file.endsWith('.d.ts')

/** Findings wait in the output dir, unsent; a published package must not carry them. */
const heldFindings = (rootDir: string, file: string) => {
  // eslint-disable-next-line node/no-process-env -- read at a spot with no VariablesService in reach; follow-up to thread one through
  const configured = process.env.PIKKUSTUDIO_FINDINGS_DIR
  const dirs = [join(rootDir, '.pikku', 'findings')]
  if (configured) dirs.push(resolve(configured))
  return dirs.some((dir) => resolve(file).startsWith(dir + sep))
}

const walk = async (dir: string): Promise<string[]> => {
  if (!existsSync(dir)) {
    return []
  }
  const entries = await readdir(dir, { withFileTypes: true })
  const files = await Promise.all(
    entries.map(async (entry) => {
      const path = join(dir, entry.name)
      return entry.isDirectory() ? walk(path) : [path]
    })
  )
  return files.flat()
}

/**
 * Only the top-level directories that hold TypeScript are code: a `src` carries
 * its `.sql` and templates to the build output, a `knowledge` of markdown does not.
 */
export const inCodeDirectories = (
  rootDir: string,
  files: string[]
): string[] => {
  const top = (file: string) => relative(rootDir, file).split(sep)[0]
  const code = new Set(
    files.filter((file) => file.endsWith('.ts')).map((file) => top(file))
  )
  return files.filter((file) => code.has(top(file)))
}

export const planDistCopies = (
  rootDir: string,
  distDir: string,
  files: string[]
): DistCopy[] => {
  return files
    .filter((file) => !tscEmitsIt(file) && !heldFindings(rootDir, file))
    .map((from) => ({
      from,
      to: join(distDir, relative(rootDir, from)),
    }))
}

export const pikkuDist = pikkuSessionlessFunc<{ distDir?: string }, void>({
  func: async ({ logger, config }, data) => {
    const { rootDir, outDir, sourceDirs, ignoreFiles, tsconfig } = config as any

    const distDir = data.distDir
      ? resolve(rootDir, data.distDir)
      : readTsconfigOutDir(resolve(rootDir, tsconfig))

    if (!distDir) {
      logger.error(
        `${tsconfig} sets no compilerOptions.outDir, so there is nowhere to copy to. Set one, or pass --dist-dir.`
      )
      process.exit(1)
    }

    const projectFiles = (
      await findSourceFiles(rootDir, sourceDirs, ignoreFiles ?? [], '**/*')
    ).filter((file) => dirname(file) !== resolve(rootDir))
    const copies = planDistCopies(rootDir, distDir, [
      ...(await walk(outDir)),
      ...inCodeDirectories(rootDir, projectFiles),
    ])

    // Validate the effective output before writing. A previous build may
    // have left a SQL asset that this build no longer copies.
    if (config.addon) {
      const outputs = new Map(copies.map(({ from, to }) => [to, from]))
      for (const file of await walk(distDir)) {
        if (!outputs.has(file) && /\.sql$/i.test(file)) outputs.set(file, file)
      }
      await checkAddonSql(rootDir, config, [...outputs.values()])
    }

    // Neither `tsc` nor a copy deletes, so a list of checks that is gone would
    // still be published and its checks run in the apps that install this.
    if (config.checksMetaJsonFile && !existsSync(config.checksMetaJsonFile)) {
      await rm(join(distDir, relative(rootDir, config.checksMetaJsonFile)), {
        force: true,
      })
    }

    for (const { from, to } of copies) {
      await mkdir(dirname(to), { recursive: true })
      await cp(from, to)
    }

    logger.info(
      `Copied ${copies.length} generated file(s) into ${relative(rootDir, distDir) || distDir}`
    )
  },
})
