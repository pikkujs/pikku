import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Logger } from '@pikku/core/services'
import { createLinePrefixer, onProcessEnd } from './dev-frontends.js'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { EMAILS_PACKAGE, entryOf } from '../wirings/emails/build-emails.js'

/** Whether the project's emails package has a `watch` script to run beside `pikku dev`. */
export const emailsWatchScript = (rootDir: string): string | undefined => {
  const manifest = join(rootDir, EMAILS_PACKAGE, 'package.json')
  if (!existsSync(manifest)) return undefined
  const scripts = JSON.parse(readFileSync(manifest, 'utf8')).scripts ?? {}
  return typeof scripts.watch === 'string' ? 'watch' : undefined
}

/**
 * Keeps the emails package rebuilt while `pikku dev` runs: its own `watch`
 * script, the way `pikku all` runs its `build`. `pikku all` has already built
 * it once, so what is running is current, and the app reads the rebuilt file
 * on its next send. The watch ends with this process. A project without a
 * `watch` script has nothing running and rebuilds with `pikku all`.
 */
export const startEmailsWatch = ({
  rootDir,
  logger,
}: {
  rootDir: string
  logger: Logger
}): { stop: () => void } | undefined => {
  const script = emailsWatchScript(rootDir)
  if (!script) return undefined
  const child = spawn(process.versions.bun ? 'bun' : 'npm', ['run', script], {
    cwd: join(rootDir, EMAILS_PACKAGE),
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const out = createLinePrefixer('[emails] ', (line) => console.log(line))
  child.stdout.on('data', (chunk) => out.push(String(chunk)))
  child.stderr.on('data', (chunk) => out.push(String(chunk)))
  child.on('exit', (code, signal) => {
    out.flush()
    if (code) {
      logger.error(
        `dev: the emails watch build exited with ${code}; run pikku all to rebuild the emails`
      )
    } else if (signal === null) {
      logger.info('dev: the emails watch build ended')
    }
  })
  const stop = () => {
    child.kill()
  }
  onProcessEnd(stop)
  logger.info(`• Rebuilding ${EMAILS_PACKAGE} on change`)
  return { stop }
}

/**
 * What `pikku dev` hands the email transport as `renderTemplate`: a render that
 * reads the project's built emails again when they changed, from
 * `@pikku/react-email/dev`, found from the emails package. A project whose
 * emails are not built with that package has none, and renders the emails its
 * service was given.
 */
export const devEmailRender = async (
  rootDir: string
): Promise<
  | ((ref: {
      name: string
      locale?: string
      data?: unknown
    }) => Promise<unknown>)
  | undefined
> => {
  const dir = join(rootDir, EMAILS_PACKAGE)
  const manifestFile = join(dir, 'package.json')
  if (!existsSync(manifestFile)) return undefined
  const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'))
  let entry: string
  try {
    const dev = createRequire(manifestFile).resolve('@pikku/react-email/dev')
    entry = entryOf(dir, manifest)
    const { reloadingRender } = await import(pathToFileURL(dev).href)
    return reloadingRender(entry)
  } catch {
    return undefined
  }
}
