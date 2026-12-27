import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'

/**
 * `.pikku/email/pikku-emails-meta.gen.json`. It says what a project's emails
 * are, never what they contain, and does not depend on the renderer that
 * produced them: a package that builds to a module exporting `renderEmail`
 * and `samples` can be described the same way.
 */
export type EmailsMeta = {
  /** The emails package, relative to the project root. */
  package: string
  templates: Record<
    string,
    {
      /** The keys of the sample data: what the email needs. */
      variables: string[]
      /** Every language the email renders in, with what it renders there. */
      locales: Record<string, { subject: string }>
    }
  >
}

/** What a built emails package must export. `locales` is optional. */
type EmailsModule = {
  renderEmail?: (ref: {
    name: string
    locale: string
    data: unknown
  }) => unknown
  samples?: Record<string, unknown>
  locales?: readonly string[]
}

export const EMAILS_PACKAGE = 'packages/emails'
export const EMAILS_META_FILE = 'email/pikku-emails-meta.gen.json'

/** `bun run build` under bun, `npm run build` otherwise: whichever runs the project. */
const defaultBuild = (dir: string, script: string): string | undefined => {
  const command = process.versions.bun ? 'bun' : 'npm'
  const result = spawnSync(command, ['run', script], {
    cwd: dir,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  return result.status === 0 ? undefined : result.stdout + result.stderr
}

export const entryOf = (dir: string, manifest: any): string => {
  const exported = manifest.exports?.['.']
  const target =
    (typeof exported === 'string' ? exported : exported?.default) ??
    exported?.import ??
    manifest.main ??
    'dist/index.js'
  return join(dir, target)
}

/** The languages: what the module says, else the inlang project's, else English. */
const localesOf = (dir: string, module: EmailsModule): string[] => {
  if (Array.isArray(module.locales) && module.locales.length) {
    return [...module.locales]
  }
  const settings = join(dir, 'project.inlang', 'settings.json')
  if (existsSync(settings)) {
    const { locales } = JSON.parse(readFileSync(settings, 'utf8'))
    if (Array.isArray(locales) && locales.length) return [...locales]
  }
  return ['en']
}

/** `packages/emails` can also be an addon about email, which is not the project's emails. */
const isAddon = (dir: string): boolean => {
  const config = join(dir, 'pikku.config.json')
  return (
    existsSync(config) &&
    Boolean(JSON.parse(readFileSync(config, 'utf8')).addon)
  )
}

const why = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/**
 * Builds the project's emails package and describes it. A project without a
 * `packages/emails` (or one with no `build` script, or one that is an addon) has
 * no emails and this does nothing. Otherwise the package's own `build` script runs, so the project's own
 * Vite config and plugin apply, and every email is rendered with its sample in
 * every language: one that does not render fails the run, named with its
 * language.
 */
export const buildEmails = async ({
  rootDir,
  outDir,
  build = defaultBuild,
}: {
  rootDir: string
  outDir: string
  build?: (dir: string, script: string) => string | undefined
}): Promise<EmailsMeta | undefined> => {
  const dir = join(rootDir, EMAILS_PACKAGE)
  const manifestFile = join(dir, 'package.json')
  if (!existsSync(manifestFile) || isAddon(dir)) return undefined
  const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'))
  if (!manifest.scripts?.build) return undefined

  const failure = build(dir, 'build')
  if (failure !== undefined) {
    throw new Error(
      `The emails package (${EMAILS_PACKAGE}) did not build:\n${failure.trim()}`
    )
  }

  const entry = entryOf(dir, manifest)
  if (!existsSync(entry)) {
    throw new Error(
      `The emails package built, but ${entry} does not exist: its package.json must export the built module.`
    )
  }
  // a new query is a new module, so a rebuild in a running `pikku dev` is read again; bun takes the query
  // of a plain path and not of a file: URL
  const specifier =
    process.platform === 'win32' ? pathToFileURL(entry).href : entry
  const module = (await import(
    `${specifier}?built=${Date.now()}`
  )) as EmailsModule
  if (typeof module.renderEmail !== 'function') {
    throw new Error(
      `${EMAILS_PACKAGE} must export renderEmail({ name, locale, data }).`
    )
  }
  if (!module.samples || typeof module.samples !== 'object') {
    throw new Error(
      `${EMAILS_PACKAGE} must export samples: made-up data for each email, which is what it is rendered and previewed with.`
    )
  }

  const locales = localesOf(dir, module)
  const templates: EmailsMeta['templates'] = {}
  for (const name of Object.keys(module.samples).sort()) {
    const data = module.samples[name]
    const rendered: Record<string, { subject: string }> = {}
    for (const locale of locales) {
      try {
        const email = (await module.renderEmail({ name, locale, data })) as {
          subject?: unknown
          html?: unknown
          text?: unknown
        }
        if (
          typeof email?.subject !== 'string' ||
          typeof email.html !== 'string' ||
          typeof email.text !== 'string'
        ) {
          throw new Error('it must return a subject, html and text')
        }
        rendered[locale] = { subject: email.subject }
      } catch (error) {
        throw new Error(
          `The email "${name}" does not render in "${locale}" with its sample: ${why(error)}`
        )
      }
    }
    templates[name] = {
      variables:
        data && typeof data === 'object' ? Object.keys(data).sort() : [],
      locales: rendered,
    }
  }

  const meta: EmailsMeta = { package: EMAILS_PACKAGE, templates }
  const file = join(outDir, EMAILS_META_FILE)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, JSON.stringify(meta, null, 2) + '\n')
  return meta
}
