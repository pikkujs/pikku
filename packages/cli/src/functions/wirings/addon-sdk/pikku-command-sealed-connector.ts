import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { ErrorCode } from '@pikku/inspector'
import { pikkuSessionlessFunc } from '#pikku/function'
import { logCommandInfoAndTime } from '../../../middleware/log-command-info-and-time.js'
import { getFileImportRelativePath } from '../../../utils/file-import-path.js'
import {
  type AiPackages,
  importableFrom,
  planSealedConnector,
  SEALED_DIR,
  SEALED_MANIFEST,
  SEALED_PROGRAM,
  SEALED_RESULT,
  type SealedPlan,
  type SealedResult,
  serializeSealedEntry,
  serversNamedIn,
  silentSources,
} from '../../../utils/sealed-connector.js'
import { formatBundleError } from '../../../deploy/bundler/format-bundle-error.js'
import { nativePackagesIn } from '../../../deploy/bundler/native-addon.js'
import { extensionOf } from '../package/addon-extension.js'

const sourceOf = (folder: string): string =>
  existsSync(folder)
    ? readdirSync(folder, { recursive: true, encoding: 'utf8' })
        .filter((file) => /(?<!\.gen|\.d|\.test)\.ts$/.test(file))
        .map((file) => readFileSync(join(folder, file), 'utf8'))
        .join('\n')
    : ''

/**
 * What asks a model, from the addon's own packages, else from the CLI's. Both
 * from one place, because a provider and a runner of two `ai` majors do not fit.
 */
const aiPackages = (rootDir: string): AiPackages | undefined => {
  for (const from of [join(rootDir, 'package.json'), import.meta.url]) {
    const { resolve } = createRequire(from)
    try {
      return {
        runner: resolve('@pikku/ai-vercel'),
        provider: resolve('@ai-sdk/openai-compatible'),
      }
    } catch {
      // The next place may have them.
    }
  }
  return undefined
}

/**
 * Writes `sealed/` beside package.json for every addon that can run sealed:
 * all of its code in one file, and what it does. Bundled from source, so it
 * needs nothing the package's own build makes later. Whether it can, and why
 * not, is published too, so nobody has to claim it.
 *
 * knowledge: a-sealed-connector-is-built-from-source-by-pikku-all
 */
export const pikkuSealedConnector = pikkuSessionlessFunc<void, boolean>({
  func: async ({ logger, config, getInspectorState, bundler }) => {
    const { addon, rootDir, addonMetaJsonFile } = config
    const extension = extensionOf(addon)
    if (!addon || !addonMetaJsonFile) return false
    const outDir = join(rootDir, SEALED_DIR)
    // Only what was generated: a folder of the maker's own stays.
    if (existsSync(join(outDir, SEALED_PROGRAM))) {
      rmSync(outDir, { recursive: true })
    }
    const resultFile = join(dirname(addonMetaJsonFile), SEALED_RESULT)
    if (extension === 'embedded') {
      rmSync(resultFile, { force: true })
      return false
    }

    const state = await getInspectorState()
    const leavesOut = silentSources(state)
    const finish = (result: SealedResult) => {
      mkdirSync(dirname(resultFile), { recursive: true })
      writeFileSync(resultFile, JSON.stringify(result, null, 2) + '\n')
      return result.runsSealed
    }
    const refuse = (why: string[]) => {
      for (const reason of why) {
        if (extension === 'sealed') {
          logger.critical(ErrorCode.INVALID_VALUE, `Cannot seal: ${reason}`)
        } else {
          logger.debug(`• Cannot run sealed: ${reason}`)
        }
      }
      return finish({ runsSealed: false, why, leavesOut })
    }

    const options = (typeof addon === 'object' && addon.sealed) || {}
    const planned = planSealedConnector(
      state,
      options,
      serversNamedIn(sourceOf(join(rootDir, 'src')))
    )
    const why = 'problems' in planned ? [...planned.problems] : []
    const pkg = JSON.parse(
      await readFile(join(rootDir, 'package.json'), 'utf-8')
    ) as {
      name: string
      files?: string[]
      main?: string
      exports?: unknown
    }
    const isPublished =
      !pkg.files ||
      pkg.files.some((f) => f.replace(/^\.\/|\/.*$/g, '') === SEALED_DIR)
    if (!isPublished) {
      why.push(
        `Add "${SEALED_DIR}" to "files" in package.json, or it is not published.`
      )
    }
    if (extension === 'sealed') {
      const open =
        pkg.exports === undefined
          ? [pkg.main ?? 'everything']
          : importableFrom(pkg.exports)
      if (open.length > 0) {
        why.push(
          `An app could still import it: "exports" in package.json opens ${open.join(', ')}. Leave only .json files and ./${SEALED_DIR}/ in it.`
        )
      }
    }
    if (why.length > 0 || !('plan' in planned)) return refuse(why)

    const { plan } = planned
    const problem = await bundle(plan).catch((error: unknown) => {
      const said = `• Sealing failed: ${formatBundleError(error)}`
      if (extension === 'sealed') logger.error(said)
      else logger.debug(said)
      return 'Its code does not fit in one file, for example because a library needs files of its own.'
    })
    if (problem) return refuse([problem])
    logger.debug(
      `• Sealed ${plan.manifest.actions.length} actions into ${SEALED_DIR}/${SEALED_PROGRAM}`
    )
    return finish({ runsSealed: true, leavesOut })

    async function bundle(plan: SealedPlan): Promise<string | undefined> {
      const asksModels = plan.manifest.models.length > 0
      const ai = asksModels ? aiPackages(rootDir) : undefined
      if (asksModels && !ai) {
        return 'Its agents need @pikku/ai-vercel and @ai-sdk/openai-compatible, which are not installed.'
      }
      const entryPath = join(dirname(config.outDir), SEALED_DIR, 'entry.gen.ts')
      mkdirSync(dirname(entryPath), { recursive: true })
      writeFileSync(
        entryPath,
        serializeSealedEntry(plan, {
          packageName: pkg.name,
          bootstrap: getFileImportRelativePath(
            entryPath,
            config.bootstrapFile,
            config.packageMappings
          ),
          ai,
        })
      )
      const bundlePath = join(outDir, SEALED_PROGRAM)
      mkdirSync(outDir, { recursive: true })
      const { metafileJson } = await bundler
        .compile({
          unitName: SEALED_DIR,
          entryPath,
          bundlePath,
          projectDir: rootDir,
          platform: 'node',
          format: 'esm',
          externals: [],
          sourcemap: false,
          emitMetafile: true,
          deadPatterns: [],
          mangleIdentifiers: true,
          splitting: false,
          // Its only way out is `fetch`, so a library has to bring the build that uses it.
          conditions: ['worker'],
          tsconfig: config.tsconfig,
          // The entry and all it loads were generated just now.
          ownProcess: true,
        })
        .catch((error: unknown) => {
          rmSync(outDir, { recursive: true })
          throw error
        })
      const native = await nativePackagesIn(rootDir, metafileJson)
      if (native.length > 0) {
        rmSync(outDir, { recursive: true })
        return `It needs ${native.join(', ')}, which has parts made for one kind of computer.`
      }
      writeFileSync(
        join(outDir, SEALED_MANIFEST),
        JSON.stringify(plan.manifest, null, 2) + '\n'
      )
      return undefined
    }
  },
  middleware: [
    logCommandInfoAndTime({
      commandStart: 'Sealing addon',
      commandEnd: 'Sealed addon',
    }),
  ],
})
