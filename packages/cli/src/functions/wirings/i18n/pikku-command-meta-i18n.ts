import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { basename, dirname, join, relative } from 'node:path'
import { PikkuError } from '@pikku/core/errors'
import {
  canonicalLocale,
  checkMetaOverrides,
  metaOverridePathToString,
} from '@pikku/core/internal/i18n'
import type {
  MetaOverrideEnglish,
  MetaOverrideFinding,
} from '@pikku/core/internal/i18n'
import { LocalMetaService } from '@pikku/core/services/local-meta'
import { ErrorCode } from '@pikku/inspector'
import { pikkuSessionlessFunc } from '#pikku/function'
import { logCommandInfoAndTime } from '../../../middleware/log-command-info-and-time.js'

export class PikkuMetaI18nError extends PikkuError {}

/** The authored catalogs live at the package root; the compiled ones sit beside the meta they override. */
const I18N_DIR = 'i18n'

/**
 * The per-unit child `pikku all --backend X` spawns for a deployed backend sees
 * only its own slice of the meta. A `--backend` run without the deploy-codegen
 * flag (the parent shared pass, `pikku dev --backend`) sees all of it and
 * checks like any other run.
 */
export const isBackendPass = (config: { backend?: string }) =>
  // eslint-disable-next-line node/no-process-env -- read at a spot with no VariablesService in reach; follow-up to thread one through
  Boolean(config.backend) && process.env.PIKKU_DEPLOY_CODEGEN === '1'

/** The short hash of an English text that `i18n/<locale>.lock.json` records a translation was made from. */
export const englishHash = (text: string) =>
  createHash('sha256').update(text).digest('hex').slice(0, 12)

const readJson = async (path: string): Promise<unknown> => {
  try {
    return JSON.parse(await readFile(path, 'utf-8'))
  } catch {
    return undefined
  }
}

const readMetaFile = async (dir: string, baseName: string) => {
  for (const suffix of ['-verbose.gen.json', '.gen.json']) {
    const parsed = await readJson(join(dir, `${baseName}${suffix}`))
    if (parsed && typeof parsed === 'object')
      return parsed as Record<string, any>
  }
  return undefined
}

/**
 * The English every override is checked against, read back from the meta
 * `pikku all` just wrote, the same files the meta service serves.
 */
export const readEnglishMeta = async (
  metaDir: string
): Promise<MetaOverrideEnglish> => {
  const meta = new LocalMetaService(metaDir)
  const [
    fn,
    trigger,
    messaging,
    workflow,
    secret,
    variable,
    credential,
    scope,
    role,
    flag,
    keypair,
    addonConsole,
  ] = await Promise.all([
    meta.getFunctionsMeta(),
    meta.getTriggerMeta(),
    meta.getMessagingMeta(),
    meta.getWorkflowMeta(),
    meta.getSecretsMeta(),
    meta.getVariablesMeta(),
    meta.getCredentialsMeta(),
    meta.getScopesMeta(),
    meta.getSystemRolesMeta(),
    meta.getFeatureFlagsMeta(),
    readMetaFile(join(metaDir, 'keypairs'), 'pikku-keypairs-meta'),
    readMetaFile(join(metaDir, 'console'), 'pikku-addon-meta'),
  ])
  return {
    function: fn,
    trigger,
    messaging,
    workflow,
    secret,
    variable,
    credential,
    scope,
    role,
    flag,
    keypair: keypair ?? {},
    node: addonConsole?.nodes ?? {},
  }
}

/**
 * Where an installed add-on's generated meta is: what its `./.pikku/*` export
 * resolves to (`dist/.pikku/addon` once built), the same place the inspector
 * reads it from, else the workspace source tree.
 */
export const resolveAddonMetaDir = (
  rootDir: string,
  packageName: string
): string | undefined => {
  const require = createRequire(join(rootDir, 'package.json'))
  try {
    return dirname(
      dirname(
        require.resolve(
          `${packageName}/.pikku/function/pikku-functions-meta.gen.json`
        )
      )
    )
  } catch {}
  for (const dir of require.resolve.paths(packageName) ?? []) {
    const root = join(dir, packageName)
    if (!existsSync(join(root, 'package.json'))) continue
    for (const candidate of [
      join(root, 'dist', '.pikku', 'addon'),
      join(root, '.pikku', 'addon'),
    ]) {
      if (existsSync(candidate)) return candidate
    }
    return undefined
  }
  return undefined
}

const CODES: Record<MetaOverrideFinding['problem'], ErrorCode> = {
  orphan: ErrorCode.META_I18N_ORPHAN_OVERRIDE,
  'placeholder-mismatch': ErrorCode.META_I18N_PLACEHOLDER_MISMATCH,
  invalid: ErrorCode.META_I18N_INVALID_CATALOG,
  'addon-in-addon': ErrorCode.META_I18N_INVALID_CATALOG,
}

type LockEntry = { en?: string; by?: string }

/**
 * The tree without the keys `findings` name, and without the branches that
 * leaves empty. A backend pass sees only its own slice of the meta, so an
 * override of something another backend holds is dropped there, not refused.
 */
export const withoutFindings = (
  tree: unknown,
  findings: Pick<MetaOverrideFinding, 'path'>[]
): unknown => {
  const copy = structuredClone(tree)
  const prune = (node: any, path: string[]): void => {
    if (!node || typeof node !== 'object' || path.length === 0) return
    const [head, ...rest] = path as [string, ...string[]]
    if (rest.length === 0) {
      delete node[head]
      return
    }
    prune(node[head], rest)
    const child = node[head]
    if (child && typeof child === 'object' && Object.keys(child).length === 0) {
      delete node[head]
    }
  }
  for (const { path } of findings) prune(copy, path)
  return copy
}

/**
 * Checks each `i18n/<locale>.json` against the meta just generated and writes
 * it, unchanged, to `<outDir>/i18n/<locale>.json` for the meta service to
 * overlay. An override of nothing, or one whose placeholders differ from the
 * English, fails the build; a missing translation never does; a translation
 * whose English changed since its lock entry was written is a warning.
 */
export const pikkuMetaI18n = pikkuSessionlessFunc<void, boolean>({
  func: async ({ logger, config }) => {
    const { rootDir, outDir } = config
    const authoredDir = join(rootDir, I18N_DIR)
    const compiledDir = join(outDir, I18N_DIR)
    const files = existsSync(authoredDir)
      ? (await readdir(authoredDir))
          .filter((f) => f.endsWith('.json') && !f.endsWith('.lock.json'))
          .sort()
      : []

    if (files.length === 0) {
      await rm(compiledDir, { recursive: true, force: true })
      return false
    }

    const isAddon = !!config.addon
    const backendPass = isBackendPass(config as { backend?: string })
    if (isAddon && !backendPass) {
      const pkg = (await readJson(join(rootDir, 'package.json'))) as
        { files?: string[]; private?: boolean } | undefined
      const listed = pkg?.files
      if (
        listed &&
        !listed.some((f) => f.replace(/^\.\//, '').split('/')[0] === I18N_DIR)
      ) {
        logger.diagnostic({
          severity: 'warn',
          code: ErrorCode.META_I18N_NOT_PUBLISHED,
          message: `${I18N_DIR}/ holds translations but package.json "files" does not list "${I18N_DIR}". The compiled overrides ship in dist, but the catalogs and their lock files do not, so whoever installs this add-on cannot see what was translated from which English.`,
        })
      }
    }

    const english = await readEnglishMeta(outDir)
    const addonEnglish: Record<string, MetaOverrideEnglish | null> = {}
    if (!isAddon) {
      const addons = ((await readJson(
        join(outDir, 'addon', 'pikku-addons-meta.gen.json')
      )) ?? {}) as Record<string, { package?: string; remote?: boolean }>
      for (const [namespace, addon] of Object.entries(addons)) {
        if (!addon?.package || addon.remote) continue
        const dir = resolveAddonMetaDir(rootDir, addon.package)
        addonEnglish[namespace] = dir ? await readEnglishMeta(dir) : null
      }
    }

    let failed = 0
    const written = new Set<string>()
    for (const file of files) {
      const locale = basename(file, '.json')
      const shown = relative(rootDir, join(authoredDir, file))
      const critical = (code: ErrorCode, message: string) => {
        failed++
        logger.critical(code, `${shown}: ${message}`)
      }
      const canonical = canonicalLocale(locale)
      if (!canonical || canonical !== locale) {
        critical(
          ErrorCode.META_I18N_INVALID_CATALOG,
          canonical
            ? `'${locale}' is not written the canonical way; rename the file to ${canonical}.json.`
            : `'${locale}' is not a locale tag; name the file after one, such as de.json or de-AT.json.`
        )
        continue
      }
      const baseLocale = (config as { metaLocale?: string }).metaLocale ?? 'en'
      if (locale.toLowerCase() === baseLocale.toLowerCase()) {
        critical(
          ErrorCode.META_I18N_INVALID_CATALOG,
          `the text in code is already ${baseLocale} (metaLocale), so there is nothing for ${file} to override; change the text in code instead.`
        )
        continue
      }
      let tree: unknown
      try {
        tree = JSON.parse(await readFile(join(authoredDir, file), 'utf-8'))
      } catch (error) {
        critical(
          ErrorCode.META_I18N_INVALID_CATALOG,
          `is not valid JSON (${(error as Error).message}).`
        )
        continue
      }

      const { findings, leaves } = checkMetaOverrides(
        tree,
        english,
        isAddon ? false : addonEnglish
      )
      if (backendPass) {
        await mkdir(compiledDir, { recursive: true })
        await writeFile(
          join(compiledDir, `${locale}.json`),
          JSON.stringify(withoutFindings(tree, findings), null, 2)
        )
        written.add(`${locale}.json`)
        continue
      }
      for (const finding of findings) {
        critical(CODES[finding.problem], finding.message)
      }

      const lock = ((await readJson(
        join(authoredDir, `${locale}.lock.json`)
      )) ?? {}) as Record<string, LockEntry>
      for (const leaf of leaves) {
        const key = metaOverridePathToString(leaf.path)
        const recorded = lock[key]?.en
        if (recorded && recorded !== englishHash(leaf.english)) {
          logger.diagnostic({
            severity: 'warn',
            code: ErrorCode.META_I18N_STALE,
            message: `${shown}: '${key}' was translated from different English; it now reads "${leaf.english}". Check the translation, then update its hash in ${locale}.lock.json.`,
          })
        }
      }

      if (findings.length === 0) {
        await mkdir(compiledDir, { recursive: true })
        await writeFile(
          join(compiledDir, `${locale}.json`),
          JSON.stringify(tree, null, 2)
        )
        written.add(`${locale}.json`)
      }
    }

    if (existsSync(compiledDir)) {
      for (const stale of await readdir(compiledDir)) {
        if (!written.has(stale))
          await rm(join(compiledDir, stale), { force: true })
      }
    }

    if (failed > 0) {
      throw new PikkuMetaI18nError(
        `${failed} problem${failed === 1 ? '' : 's'} in ${I18N_DIR}/: fix the overrides above, or delete them to show the English.`
      )
    }
    return true
  },
  middleware: [
    logCommandInfoAndTime({
      commandStart: 'Checking translated meta',
      commandEnd: 'Checked translated meta',
    }),
  ],
})
