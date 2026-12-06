---
name: pikku-react-email
description: >-
  Writing emails as React components in a project's packages/emails package: the components and prop types from @pikku/react-email (never react-email directly), className styles turned into inline styles by the emailStyles Vite plugin from the project theme, the package's vite.config and build, the samples file, and how pikku dev shows an edited email (a watch build and a reload of the built file). Use for "change this email's design", "add an email template", "this class fails the email build". For sending and providers, use pikku-emails.
installGroups: [core]
---

# Pikku React Email

Emails are React components in a `packages/emails` workspace package, written with the components of `@pikku/react-email` and ordinary `className`. `@pikku/react-email/vite` turns the classes into inline styles when the package is built, using the project theme, so Tailwind does not run when an email is sent. The server renders the component with `react-dom/server`. What an email is, sending it, providers and wording are in `pikku-emails`.

**The import contract.** Components and their prop types come from `@pikku/react-email` and nowhere else; `react-email` is an implementation detail that can be swapped without touching a project. A project file that imports `react-email` or `@react-email/*` fails the build, naming file and line.

## Agent Operating Procedure

1. Edit `packages/emails/src` and `packages/emails/messages`. Never edit `dist/` or `src/paraglide/`.
2. `pikku all` builds the package, which the backend imports; run `pikku all` (or the package's `build`) before type-checking or running a production backend. Under `pikku dev` a watch build rebuilds an edit and the next send shows it, with no restart (see Dev rendering); run the build yourself to be sure before reading a render.
3. Validate by calling `renderEmail` with the data in `samples` and reading `subject`, `html` and `text`.
4. A build failure naming a class is the finding: change the class, do not work around the plugin.

## The package

```text
packages/emails/
  package.json             # exports ./dist/index.js and ./dist/index.d.ts
  vite.config.mjs          # library build with emailStyles()
  tsconfig.json            # "jsx": "react-jsx"
  tsconfig.build.json      # emitDeclarationOnly into dist
  project.inlang/          # paraglide settings
  messages/en.json         # one file per language
  src/
    types.ts               # template names and their data: plain .ts
    index.ts               # renderEmail
    samples.ts             # made-up data for each email, for previews
    layout.tsx             # shared shell
    magic-link.tsx         # one email: its component and subject
```

Functions are plain `.ts` and the backend's tsconfig has no JSX, so the package publishes built JavaScript plus declarations. Exporting `.tsx` source fails the backend typecheck. For the same reason `types.ts` imports no component.

```json
{
  "exports": {
    ".": { "types": "./dist/index.d.ts", "default": "./dist/index.js" }
  },
  "scripts": {
    "build": "paraglide-js compile --project ./project.inlang --outdir ./src/paraglide --strategy baseLocale --emit-ts-declarations && vite build && tsc -p tsconfig.build.json"
  },
  "dependencies": {
    "react": "^19",
    "react-dom": "^19"
  },
  "devDependencies": {
    "@inlang/paraglide-js": "^2",
    "@pikku/react-email": "^0.12.0",
    "@types/react": "^19",
    "@types/react-dom": "^19",
    "magic-string": "^0.30.21",
    "oxc-parser": "^0.161.0",
    "vite": "^7"
  }
}
```

`@pikku/react-email` owns `react-email` (pinned exactly), `@react-email/render` (pinned) and `html-to-text`, so the project lists none of them. They are build tools here: `react-email` ships its own CLI and preview server with `esbuild`, `socket.io` and `tailwindcss`, which a running backend must not install. The emails build bundles the components and `toText` into `dist/index.js`, so the only runtime dependencies are `react` and `react-dom` (peers of `@pikku/react-email`: the project lists them, so there is one copy of React and `@types/react` resolves from the project). `@pikku/react-email`, `oxc-parser`, `magic-string` and `vite` are dev dependencies. Import components and their prop types from `@pikku/react-email` (`import { Button } from '@pikku/react-email'`) and nowhere else: they are that package's API, `react-email` is an implementation detail that may change, and `emailStyles` fails the build, naming file and line, on an import from `react-email` or `@react-email/*`. `Tailwind`, `render`, `CodeBlock` and `Markdown` are not exported. Do not add `react-email`, `@react-email/components` (deprecated) or `@react-email/render`, and do not use `<Tailwind>`. Do not make `@pikku/react-email` a dependency: a production install would pull the build tools back in.

```javascript
// vite.config.mjs
import { emailStyles } from '@pikku/react-email/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [emailStyles({ theme: '../theme/theme.css' })],
  build: {
    minify: false,
    // emptied first, the backend's types are gone while a rebuild runs
    emptyOutDir: false,
    lib: { entry: 'src/index.ts', formats: ['es'] },
    rollupOptions: {
      // only react is installed in production: the components and @pikku/react-email are bundled in
      external: (id) =>
        /^react(-dom)?(\/|$)/.test(id) || id.startsWith('node:'),
      output: { entryFileNames: '[name].js' },
    },
  },
})
```

## Writing an email

```ts
// src/types.ts
export type EmailTemplates = {
  'magic-link': { email: string; signInUrl: string }
}
export type EmailName = keyof EmailTemplates
export type EmailLocale = 'en'
export type EmailTemplateRef<N extends EmailName = EmailName> = {
  [K in N]: { name: K; locale?: EmailLocale; data: EmailTemplates[K] }
}[N]
export type RenderedEmail = { subject: string; html: string; text: string }
```

```tsx
// src/magic-link.tsx
import { Button } from '@pikku/react-email'
import { Layout } from './layout.js'
import { m } from './paraglide/messages.js'
import type { EmailLocale, EmailTemplates } from './types.js'

type Props = EmailTemplates['magic-link'] & { locale: EmailLocale }

export const subject = (locale: EmailLocale) =>
  m.magic_link_subject({}, { locale })

export const MagicLink = ({ signInUrl, locale }: Props) => (
  <Layout locale={locale}>
    <Button
      href={signInUrl}
      className="rounded-lg bg-primary px-6 py-3 text-primary-foreground"
    >
      {m.magic_link_cta({}, { locale })}
    </Button>
  </Layout>
)
```

```ts
// src/index.ts
import { toText } from '@pikku/react-email'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import * as magicLink from './magic-link.js'
import type {
  EmailLocale,
  EmailName,
  EmailTemplateRef,
  EmailTemplates,
  RenderedEmail,
} from './types.js'

export { samples } from './samples.js'
export type * from './types.js'

type Entry<N extends EmailName> = {
  body: (data: EmailTemplates[N], locale: EmailLocale) => ReactElement
  subject: (locale: EmailLocale) => string
}

const templates: { [N in EmailName]: Entry<N> } = {
  'magic-link': {
    body: (data, locale) =>
      createElement(magicLink.MagicLink, { ...data, locale }),
    subject: magicLink.subject,
  },
}

export const renderEmail = <N extends EmailName>({
  name,
  locale = 'en',
  data,
}: EmailTemplateRef<N>): RenderedEmail => {
  if (!Object.hasOwn(templates, name))
    throw new Error(`Unknown email template: ${name}`)
  const { body, subject }: Entry<N> = templates[name]
  const html = '<!DOCTYPE html>' + renderToStaticMarkup(body(data, locale))
  const text = toText(html)
  return { subject: subject(locale), html, text }
}
```

## Sample data

`samples` is what an email is previewed with: tools list the emails by its keys and render each with its value, so an email without a sample does not show up. The type makes `tsc` ask for the new one. Use made-up values, never a real person's.

```ts
// src/samples.ts
import type { EmailName, EmailTemplates } from './types.js'

export const samples: { [N in EmailName]: EmailTemplates[N] } = {
  'magic-link': {
    email: 'sam@example.com',
    signInUrl: 'https://example.com/sign-in/4f9a',
  },
}
```

The Pikku starter and the `online-shop` and `field-service` templates share this layout: `packages/emails` with `samples.ts`, the single-file build, the package's `watch` script, and the `built-emails` helper in the functions' `lib` to copy from. A template that has no frontend keeps its own `theme.css` in `packages/emails`; one with a frontend points `emailStyles` at the app's theme file.

## Dev rendering

The app always renders the built `dist/index.js`, in dev too: what is sent under `pikku dev` is exactly what ships. A watch build keeps it current, and the email service imports it again when it changed.

- **Watch build.** `pikku all` builds the emails package first with its own `build` script, renders every email with its `samples` in every language (a failure names the email and the language), and writes `.pikku/email/pikku-emails-meta.gen.json`. `pikku dev` then runs the package's `watch` script (`"watch": "pikku-react-email watch"`) beside the app: `vite build --watch` (with `emptyOutDir: false`, so `dist` is never empty while it rebuilds), `tsc --watch` for the declarations, and the paraglide message compile when `messages/` changes. An edit to a component, a message or the theme shows on the next send, without a restart, and the project needs no dev or prebuild script. An agent that edits an email and wants to be sure runs `pikku all`.
- **Reload.** Under `pikku dev` the runtime passes a logging `LocalEmailService`; the project's template service then renders through a function that reads the built file's `mtime` and size and, when they changed, imports it again with that as a query (`import(`${file}?v=${mtimeMs}-${size}`)`, a plain path: `bun` does not take the query of a `file:` URL). An unchanged file is not imported again, and a build still being written keeps the last good one.
- **Deploys.** Production keeps a plain static `import { renderEmail } from '@project/emails'`. The reload code reaches `node:fs`, `node:url` and the built file only through variables, so a bundler for a worker leaves them alone, and a runtime without them returns `undefined` and keeps the static import. Do not put a static `node:fs` import in the service.

```ts
// packages/functions/src/lib/built-emails.ts
export const reloadingRender = async (): Promise<EmailRender | undefined> => {
  try {
    const fs = 'node:fs'
    const url = 'node:url'
    const { statSync } = await import(fs)
    const { fileURLToPath, pathToFileURL } = await import(url)
    const file = fileURLToPath(import.meta.resolve('@project/emails'))
    const base = process.platform === 'win32' ? pathToFileURL(file).href : file
    let key = ''
    let loaded: { renderEmail: EmailRender } | undefined
    return async (ref) => {
      const { mtimeMs, size } = statSync(file)
      const now = `${mtimeMs}-${size}`
      if (now !== key) {
        try {
          const target = `${base}?v=${now}`
          loaded = await import(target)
          key = now
        } catch (error) {
          if (!loaded) throw error // otherwise a build that is still writing: keep the last good one
        }
      }
      return loaded!.renderEmail(ref)
    }
  } catch {
    return undefined
  }
}
```

The template service takes it as its `render` option, only when the runtime's `emailService` is a `LocalEmailService`. Deploy bundles carry the built emails (react, react-dom and the components, about 230 KB) and none of react-email's tooling; `verifiers/emails` checks both Pikku's node and worker bundles for `tailwindcss`, `socket.io`, `esbuild`, `chokidar`, `prismjs`, `marked`, `css-tree`, `prettier` and `react-email`. If a deploy ships a `node_modules` that holds any of them, something imports `react-email` outside the emails build (a project file, or `@pikku/react-email` listed as a runtime dependency): look at `exact-dependencies.json` in the unit and at the emails package's `dependencies`, which must be `react` and `react-dom` only.

A `.tsx` edit that breaks a class fails the watch build with the plugin's message and the app keeps the last good build.

## Styles

- Colours, radius and fonts come from the theme stylesheet given to `emailStyles`. The `.dark` block is ignored.
- `className` must be a literal string or a choice between literal strings. `cn()`, `clsx()`, assembled strings and a `className` passed through from a prop fail the build, as does a `className` beside a spread or beside a `style` that is not an object.
- A class that cannot be an inline style (`hover:`, `md:`) fails the build.
- A component of your own that is given a `className` must accept `style` and pass it on. Nothing checks this.
