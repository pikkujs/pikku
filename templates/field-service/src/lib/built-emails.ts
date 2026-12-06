import type { EmailRender } from './email-service.js'

/**
 * Renders from the built the emails package (`dist/index.js`), and imports it
 * again whenever that file changed, so an edit that the watch build wrote shows
 * on the next send without a restart. It is what runs under `pikku dev`; nothing
 * else calls it, and a deployed app keeps the plain static import in
 * `email-service.ts`.
 *
 * Safe to be bundled: `node:fs`, `node:url` and the built file are all imported
 * through variables, so a bundler for a worker leaves them alone, and a runtime
 * without them (`import.meta.resolve` or `node:fs` missing) gets `undefined`
 * and renders its static import.
 */
export const reloadingRender = async (): Promise<EmailRender | undefined> => {
  try {
    const fs = 'node:fs'
    const url = 'node:url'
    const { statSync } = await import(fs)
    const { fileURLToPath, pathToFileURL } = await import(url)
    const file = fileURLToPath(
      import.meta.resolve('@pikku/example-field-service-emails')
    )
    // bun reads a file: URL's query as part of the cache key only when it is a plain path, so a path is used where
    // the platform takes one
    const base = process.platform === 'win32' ? pathToFileURL(file).href : file

    let key = ''
    let loaded: { renderEmail: EmailRender } | undefined
    return async (ref) => {
      const { mtimeMs, size } = statSync(file)
      const now = `${mtimeMs}-${size}`
      if (now !== key) {
        try {
          // a new URL is a new module: the unchanged file is not imported again
          const target = `${base}?v=${now}`
          loaded = await import(target)
          key = now
        } catch (error) {
          // a build that is still writing: keep the last good one
          if (!loaded) throw error
        }
      }
      return loaded!.renderEmail(ref)
    }
  } catch {
    return undefined
  }
}
