import { basename, relative, sep } from 'node:path'
import { findFrontends } from '@pikku/code-edit/brand'
import { pikkuCheck } from '@pikku/core/check'

const APP_NAMES = ['Pikku Studio Starter', 'Pikku Starter', 'Pikku App']
const TITLE = 'Pikku App'
const EMAIL_NAME = 'Pikku Starter'
const EMAIL_BRAND = 'packages/emails/src/brand.ts'

const isPlaceholderName = (name: string, slug: string): boolean =>
  APP_NAMES.includes(name) || name.toLowerCase() === slug.toLowerCase()

/** The app name in a messages file. One that cannot be read is another check's to report. */
const appNameIn = (messages: string | undefined): unknown => {
  try {
    return JSON.parse(messages ?? '{}')?.app__name
  } catch {
    return undefined
  }
}

export const placeholderBrand = pikkuCheck({
  title: 'The brand has no template names left in it',
  applies: ({ files }) =>
    findFrontends(files.root).length > 0 || files.exists(EMAIL_BRAND),
  func: async ({ files }, _data, { report }) => {
    const stillNamed = (id: string, path: string, name: string, fix: string) =>
      report.warn(id, {
        message: `${path}: still uses the template name "${name}"`,
        path,
        fix,
      })

    const frontends = findFrontends(files.root)
    for (const { dir } of [
      ...frontends.filter((f) => f.primary),
      ...frontends.filter((f) => !f.primary),
    ]) {
      const within = relative(files.root, dir).split(sep).join('/')
      const at = (path: string) => (within ? `${within}/${path}` : path)

      const messages = at('messages/en.json')
      const name = appNameIn(await files.read(messages))
      if (typeof name === 'string' && isPlaceholderName(name, basename(dir))) {
        stillNamed(
          'placeholder-brand-name',
          messages,
          name,
          "set `app__name` to this app's real name — it is the wordmark in the shell, the phone bar and the auth screens, and a slug is not a brand"
        )
      }

      const meta = at('src/app-meta.ts')
      const page = files.exists(meta) ? meta : at('src/routes/__root.tsx')
      if ((await files.read(page))?.includes(TITLE)) {
        stillNamed(
          'placeholder-brand-title',
          page,
          TITLE,
          "set the `title`, `og:title` and `og:site_name` meta to the app's real name and its description to what the app does — this is the browser tab and every shared link"
        )
      }
    }

    const emailName = /appName\s*=\s*['"`](.*?)['"`]/.exec(
      (await files.read(EMAIL_BRAND)) ?? ''
    )?.[1]
    if (emailName === EMAIL_NAME) {
      stillNamed(
        'placeholder-brand-email',
        EMAIL_BRAND,
        EMAIL_NAME,
        "set `appName` to the app's real name — the confirm-address and reset-password emails send from the first signup"
      )
    }
  },
})
