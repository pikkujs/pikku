import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import { ErrorCode } from '@pikku/inspector'
import { pikkuSessionlessFunc } from '#pikku/function'
import { logCommandInfoAndTime } from '../../../middleware/log-command-info-and-time.js'
import { getFileImportRelativePath } from '../../../utils/file-import-path.js'
import {
  planSealedConnector,
  SEALED_DIR,
  SEALED_MANIFEST,
  SEALED_PROGRAM,
  serializeSealedEntry,
} from '../../../utils/sealed-connector.js'

/**
 * Writes `sealed/` beside package.json for a connector whose config says
 * `addon.sealed`: all of its code in one file, and what it does. Bundled from
 * source, so it needs nothing the package's own build makes later.
 *
 * knowledge: a-sealed-connector-is-built-from-source-by-pikku-all
 */
export const pikkuSealedConnector = pikkuSessionlessFunc<void, boolean>({
  func: async ({ logger, config, getInspectorState, bundler }) => {
    const addon = typeof config.addon === 'object' ? config.addon : undefined
    const outDir = join(config.rootDir, SEALED_DIR)
    if (!addon?.sealed) return false

    const fail = (problem: string) =>
      logger.critical(ErrorCode.INVALID_VALUE, `Cannot seal: ${problem}`)

    const state = await getInspectorState()
    const planned = planSealedConnector(
      state,
      addon.sealed === true ? {} : addon.sealed,
      addon.extension === true
    )
    if ('problems' in planned) {
      planned.problems.forEach(fail)
      return false
    }

    const pkg = JSON.parse(
      await readFile(join(config.rootDir, 'package.json'), 'utf-8')
    ) as { files?: string[] }
    const isPublished =
      !pkg.files ||
      pkg.files.some((f) => f.replace(/^\.\/|\/.*$/g, '') === SEALED_DIR)
    if (!isPublished) {
      fail(
        `add "${SEALED_DIR}" to "files" in package.json, or it is not published.`
      )
      return false
    }

    const { singletonServicesFactory, wireServicesFactory } =
      state.filesAndMethods
    const entryPath = join(dirname(config.outDir), SEALED_DIR, 'entry.gen.ts')
    const factory = (found?: { file: string; variable: string }) =>
      found && { path: found.file, variable: found.variable }
    mkdirSync(dirname(entryPath), { recursive: true })
    writeFileSync(
      entryPath,
      serializeSealedEntry(
        planned.plan,
        {
          singleton: factory(singletonServicesFactory),
          wire: factory(wireServicesFactory),
        },
        (file) =>
          getFileImportRelativePath(entryPath, file, config.packageMappings)
      )
    )

    if (existsSync(outDir)) rmSync(outDir, { recursive: true })
    mkdirSync(outDir)
    const bundlePath = join(outDir, SEALED_PROGRAM)
    await bundler.compile({
      unitName: SEALED_DIR,
      entryPath,
      bundlePath,
      projectDir: config.rootDir,
      platform: 'node',
      format: 'esm',
      externals: [],
      sourcemap: false,
      emitMetafile: false,
      deadPatterns: [],
      mangleIdentifiers: true,
      splitting: false,
    })
    writeFileSync(
      join(outDir, SEALED_MANIFEST),
      JSON.stringify(planned.plan.manifest, null, 2) + '\n'
    )
    logger.debug(
      `• Sealed ${planned.plan.manifest.actions.length} actions into ${relative(config.rootDir, bundlePath)}`
    )
    return true
  },
  middleware: [
    logCommandInfoAndTime({
      commandStart: 'Sealing connector',
      commandEnd: 'Sealed connector',
    }),
  ],
})
