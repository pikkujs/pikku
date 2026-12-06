---
name: pikku-emails
description: >-
  Transactional emails (verification, reset, invitation, receipt) written in React: the packages/emails workspace package, react-email, className styles from the project theme, per-language wording with paraglide, typed template names, EmailService.
installGroups: [core]
---

# Pikku Emails

Emails are React components in a `packages/emails` workspace package, written with the `react-email` components (re-exported by `@pikku/react-email`) and ordinary `className`. `@pikku/react-email/vite` turns the classes into inline styles when the package is built, using the project theme, so Tailwind does not run when an email is sent. The server renders the component with `react-dom/server`.

HTML templates in `emails/` and the CLI commands that compiled them are gone. A `pikku.config.json` that still sets `emailTemplatesDir` is refused: rewrite the templates as below, then delete the key and the directory.

A project that already has a `packages/emails`, such as one created from a Pikku starter that ships it, may hold `magic-link`, `reset-password`, `invitation`, `receipt` or `welcome`: edit or delete what is there before writing a new one.

## Agent Operating Procedure

1. Edit `packages/emails/src` and `packages/emails/messages`. Never edit `dist/` or `src/paraglide/`.
2. Build the package (`bun run --filter <emails package> build`) before type-checking or running a production backend: it imports the built output. Under `pikku dev` the emails render from source, so an edit shows on the next send with no build and no restart (see Dev rendering).
3. Validate by calling `renderEmail` with the data in `samples` and reading `subject`, `html` and `text`. A typecheck says nothing about how it reads.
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

## Dev rendering

`pikku dev` renders the emails from source: `createEmailSource` in `@pikku/react-email/dev` loads the entry through Vite's SSR loader with the project's own `vite.config` (so `emailStyles` runs) and re-reads the disk on every send. A component, a message file or the theme edited while `dev` runs shows on the next send. Production keeps the built package and never loads Vite.

```javascript
// packages/emails/dev.js, exported as "./dev" next to "."
import { compile } from '@inlang/paraglide-js'
import { createEmailSource } from '@pikku/react-email/dev'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('.', import.meta.url))
const source = createEmailSource({
  root,
  entry: 'src/index.ts',
  // messages are compiled to src/paraglide: run again when messages/ changed
  generated: {
    watch: 'messages',
    run: () =>
      compile({
        project: join(root, 'project.inlang'),
        outdir: join(root, 'src/paraglide'),
        strategy: ['baseLocale'],
        emitTsDeclarations: true,
      }),
  },
})
export const renderEmail = async (ref) => (await source.load()).renderEmail(ref)
```

Give the template service a `render` option (default `renderEmail` from the built package) and pass the dev one only when the runtime's `emailService` is a `LocalEmailService`. Import it through a variable (`const dev = '@project/emails/dev'; await import(dev)`) so a bundler does not pull Vite into a deploy. The injected service stays the transport, and the choice of the renderer follows it: when the runtime passed in its logging service, the source renderer is used and nothing is delivered. A project that uses its own real provider instead of the passed-in one under `pikku dev` sends mail rendered from source, and that is the project's decision.

Know: the dev and the built path must render the same HTML (the package's tests compare them); a `.tsx` edit that breaks a class fails that send with the plugin's message; `dev.js` is plain JavaScript with a `dev.d.ts`, because a `.ts` file there is not loaded by every runtime. After changing `@pikku/react-email` itself the project's packed copy needs repacking.

## Styles

- Colours, radius and fonts come from the theme stylesheet given to `emailStyles`. The `.dark` block is ignored.
- `className` must be a literal string or a choice between literal strings. `cn()`, `clsx()`, assembled strings and a `className` passed through from a prop fail the build, as does a `className` beside a spread or beside a `style` that is not an object.
- A class that cannot be an inline style (`hover:`, `md:`) fails the build.
- A component of your own that is given a `className` must accept `style` and pass it on. Nothing checks this.

## Wording

Wording lives in `messages/<locale>.json` and is called with the locale on every call: `m.key({ name }, { locale })`. Never call `setLocale`: emails for different people render in one process. A new language goes in `messages/`, `project.inlang/settings.json` and `EmailLocale`; pass the recipient's own language as `locale` on the send.

## Sending

The project's email service renders template sends and hands the result to a delegate (Resend, SES, SMTP). Type it so only existing templates, with their data, can be sent:

```ts
import {
  LocalEmailService,
  type EmailService,
  type SendEmailInput,
  type SendEmailResult,
  type SendHTMLEmailInput,
  type SendTemplateEmailInput,
  type SendTextEmailInput,
} from '@pikku/core/services'
import {
  renderEmail,
  type EmailTemplateRef,
  type RenderedEmail,
} from '@project/emails'

export type ProjectEmailInput =
  | SendTextEmailInput
  | SendHTMLEmailInput
  | (Omit<SendTemplateEmailInput, 'template'> & { template: EmailTemplateRef })

export interface ProjectEmailService {
  // generic over `SendEmailInput` and narrowed in the parameter, or it stops being an `EmailService`
  send<T extends SendEmailInput>(
    input: T & ProjectEmailInput
  ): Promise<SendEmailResult>
}

export class TemplateEmailService implements ProjectEmailService {
  constructor(
    private readonly delegate: EmailService = new LocalEmailService(),
    // `renderEmail` from the built package; the dev one under `pikku dev` (see Rendering from source)
    private readonly render: (
      ref: EmailTemplateRef
    ) => RenderedEmail | Promise<RenderedEmail> = renderEmail
  ) {}

  async send(input: ProjectEmailInput): Promise<SendEmailResult> {
    if (!('template' in input) || !input.template)
      return this.delegate.send(input)
    const { template, ...message } = input
    const rendered = await this.render(template)
    return this.delegate.send({
      ...message,
      subject: message.subject ?? rendered.subject,
      html: rendered.html,
      text: rendered.text,
    })
  }
}
```

Declare `emailService: ProjectEmailService` in the project's `SingletonServices`. What a runtime passes in as `existingServices.emailService` is only the transport (`pikku dev` and `pikku serve` pass one that logs and sends nothing), so wrap it rather than taking it in place of yours:

```ts
const emailService = new TemplateEmailService(
  existingServices?.emailService ?? new LocalEmailService()
)
```

```jsonc
// pikku.config.json: replacing a service the runtime passed in is deliberate here
{ "allowShadowedServices": ["emailService"] }
```

`existingServices?.emailService ?? new TemplateEmailService()` is the wrong way round: under `pikku dev` nothing is rendered. Using your own provider in place of the passed-in transport sends real mail from a local run, rendered from source: that is your choice to make, and nothing here guards it.

An email sent because something happened is a step in a `pikkuWorkflowFunc`, started with `rpc.startWorkflow`, even with one step, so a failed send shows and can retry. A function never sends one inline. An auth callback such as `sendMagicLink` runs inside the auth request: keep that endpoint synchronous and hand only the send to a workflow from the callback.

`EmailService.send` takes no idempotency key. A workflow retries a step, so where a retry must not resend an accepted message, have the project's service pass a stable key for that send to a provider that supports one.

`pikku doc email EmailAttachment` lists the attachment fields.
