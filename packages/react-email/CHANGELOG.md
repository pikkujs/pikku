# @pikku/react-email

## 0.12.5

### Patch Changes

- fb96fd7: Streamed agent reasoning reaches the client with its text; it arrived empty. A remote addon credential that is an object is refused instead of being sent as `[object Object]`. Binary data sent on an event stream is written as its text on every server. The Cloudflare workflow client rejects an unsupported call instead of throwing at once. The flow `groupBy` function accepts values such as `constructor` and tells objects apart. A missing schema validator is reported as an error with a stack. Every line of a text sent on an event stream stays in its one event on Express, Fastify and uws. Output read from a child process keeps letters that arrive in two pieces.
- 23b118b: A request handed to Better Auth keeps query names with a dot, such as `openid.mode`, and every value of a repeated name; the first arrived as `[object Object]`, the second joined with commas. A webhook source with several methods is recognised, so `incomingWebhookService` is created for it. `pikku-react-email watch` keeps running when the messages folder cannot be watched.
- b049039: **Breaking:** an email is rendered before it is sent. `messaging.email.send` takes a text or an HTML email; spread what your renderer returns into it: `send({ to, ...renderEmail({ name, data }) })`. Removed: `template` sends, `TemplateEmailService`, `TypedEmailService` and their types, the emails build of `pikku all` and its `.pikku/email` file, the emails watch and re-render of `pikku dev`, and `@pikku/react-email/dev`. The sign-in recipes of `@pikku/code-edit` and the CLI's email examples send plain text and need no emails package. A project that keeps a `packages/emails` builds it with its own script before `pikku all` and `pikku dev`. See "Emails are rendered before they are sent" in `docs/MIGRATION.md`.

## 0.12.4

### Patch Changes

- 81b4e3a: Node.js 26 is now the minimum. Node 24 and older are no longer supported. Projects and addons that `pikku` creates depend on `@types/node` 26.

## 0.12.3

### Patch Changes

- 444688f: Write the `pikku-react-email` bin target as `bin/pikku-react-email.mjs`, the form npm stores, so publishing no longer prints the "script name ... was invalid and removed" warning.

## 0.12.2

### Patch Changes

- f3e1500: Refresh third-party dependencies across the workspace. The Vite plugins now accept Vite 8, the browser service accepts Puppeteer Core 26.2.0, and React Email accepts Paraglide 3, Magic String 1 and Oxc Parser 0.163 alongside the existing peer versions.

## 0.12.1

### Patch Changes

- 5612afc: `@pikku/core/services` has `TemplateEmailService`, the typed email service every project that sends templated emails used to copy: it renders a template reference with the built emails module it is given (core reads no file and knows no renderer) and sends through the transport; `TypedEmailService<Ref>` types a project's `emailService`. `LocalEmailService` can carry a `renderTemplate`, which `pikku dev` sets from `@pikku/react-email/dev` so an edited email shows on the next send without a restart. `@pikku/react-email` is build-only and ships the rest of what projects copied: `emailsViteConfig({ theme })` from `/vite`, and `pikku-react-email build | compile | watch`.
- 5b68c8f: Translucent colours are written as `rgba()`, a longhand class is no longer overridden by a shorthand written after it, a
  value holding `;` is kept whole, and a `className` beside a spread or beside a `style` that is not an object fails the
  build with its file and line instead of crashing or silently dropping styles.
- 37b446e: `@pikku/react-email` is a new package. `emailStyles({ theme })` from `@pikku/react-email/vite` is a Vite plugin for emails written in React: it turns `className` into inline styles at build time using the project theme, so an email carries no Tailwind and no stylesheet when it is sent. A class that cannot be an inline style, or is not known at build time, fails the build.
- 12d4c83: `@pikku/react-email` is the one package an email needs, and a project lists it as a dev dependency. Its root entry re-exports the `react-email` content components by name and adds `toText(html)`; it depends on `react-email`, `@react-email/render` (both pinned) and `html-to-text`, and `react` and `react-dom` are its peers. The project's emails build bundles those into `dist`, so a running backend installs only `react` and `react-dom`, and none of `react-email`'s CLI, `esbuild`, `socket.io` or `tailwindcss`. `oxc-parser` and `magic-string` are optional peers loaded only by `@pikku/react-email/vite`, which names a missing one. Under `pikku dev` the app renders the built `dist/index.js` and imports it again when the watch build changed it, so an edit shows on the next send and dev is exactly what ships; there is no dev loader. The `pikku examples` emails import from `@pikku/react-email`. The components are the package's own API: `emailStyles` fails the build, with file and line, on a project file that imports `react-email` or `@react-email/*`.
- 9ec7753: Raise the `@inlang/paraglide-js` range to `^2.29.3`: 2.20.2 crashes under TypeScript 7.
- 96bcdaf: `pikku all` builds a project's `packages/emails` with the package's own `build` script, renders every email with its `samples` in every language (a failure names the email and the language) and writes `.pikku/email/pikku-emails-meta.gen.json`: the emails, the keys of their sample data and the subject in each language. `pikku dev` runs the package's `watch` script beside the app, and `@pikku/react-email` ships `pikku-react-email watch` for it, so a project needs no dev or prebuild script of its own. The `pikku examples` emails register a sample.
- f98ab01: `@pikku/react-email/messages` exports `compileMessages(root, outdir?)`, the paraglide compile that `pikku-react-email build`, `compile` and `watch` run, so a preview server or a starter script no longer copies it. `@inlang/paraglide-js` is an optional peer dependency.
