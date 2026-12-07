import { statSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

/** What a project's built emails module exports, as far as rendering goes. */
type EmailsModule<Ref, Rendered> = {
  renderEmail: (ref: Ref) => Rendered | Promise<Rendered>
}

/**
 * Renders from the built emails at `file` (the package's `dist/index.js`), and
 * imports the file again whenever it changed, keyed on its mtime and size, so an
 * edit that the watch build wrote shows on the next send without a restart. An
 * unchanged file is not imported again, and a build that is still being written
 * keeps the last good one.
 *
 * This is for `pikku dev` only, which passes it to the project's email service
 * as the transport's `renderTemplate`. It reads files, so nothing that ships
 * imports it.
 */
export const reloadingRender = <Ref, Rendered>(
  file: string
): ((ref: Ref) => Promise<Rendered>) => {
  // bun takes the query of a plain path and not of a file: URL
  const base = process.platform === 'win32' ? pathToFileURL(file).href : file
  let key = ''
  let loaded: EmailsModule<Ref, Rendered> | undefined
  return async (ref) => {
    const { mtimeMs, size } = statSync(file)
    const now = `${mtimeMs}-${size}`
    if (now !== key) {
      try {
        // a new URL is a new module: the unchanged file is not imported again
        loaded = (await import(`${base}?v=${now}`)) as EmailsModule<
          Ref,
          Rendered
        >
        key = now
      } catch (error) {
        if (!loaded) throw error
      }
    }
    return loaded!.renderEmail(ref)
  }
}
