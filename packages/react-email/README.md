# @pikku/react-email

Everything an email written in React needs, in one package: the `react-email` components, a text helper, a Vite plugin
that turns `className` into inline styles with the project theme.
Email clients ignore most stylesheets, and with this neither Tailwind nor a stylesheet is needed when an email is sent.

## Install

```bash
npm install react react-dom
npm install -D @pikku/react-email vite oxc-parser magic-string @types/react
```

Everything an email needs is a **dev** dependency: `@pikku/react-email` depends on `react-email` (pinned to `6.11.19`),
`@react-email/render` (pinned) and `html-to-text`, and `react-email` ships a CLI and preview server with `esbuild`,
`socket.io` and `tailwindcss` that a running backend must not install. Build the emails package with the Vite config
below, which bundles the components and `toText` into `dist/index.js`: the only runtime dependencies are `react` and
`react-dom`. `react` and `react-dom` are peers of `@pikku/react-email`, so there is one copy of React. `oxc-parser` and
`magic-string` are optional peers, needed only to build emails (with `vite`, which runs the plugin).

## Components and text

The components are this package's API: import them from `@pikku/react-email` and never from `react-email` or
`@react-email/*`. `react-email` is an implementation detail that can be swapped without changing a project, and
`emailStyles` fails the build, with file and line, on a direct import. `Tailwind`, `render`, `CodeBlock` and `Markdown`
are deliberately not exported (build-time, or they pull in `tailwindcss`, `prismjs` and `marked`); `Markdown` is a
candidate for the CMS emails work.

```tsx
import { Button, Heading, toText } from '@pikku/react-email'
```

The root entry exports `Body`, `Button`, `CodeInline`, `Column`, `Container`, `Font`, `Head`, `Heading`, `Hr`, `Html`, `Img`,
`Link`, `Preview`, `Row`, `Section`, `Text`, their `*Props` types, and `toText(html)`, the plain-text alternative of an
email. It imports none of `oxc-parser` or `magic-string`.

## Usage

A project's `packages/emails` package is built with this package and runs none of it:

```javascript
// packages/emails/vite.config.mjs
import { emailsViteConfig } from '@pikku/react-email/vite'

export default emailsViteConfig({ theme: '../theme/theme.css' })
```

```json
{
  "scripts": {
    "build": "pikku-react-email build",
    "watch": "pikku-react-email watch",
    "tsc": "pikku-react-email compile && tsc --noEmit"
  }
}
```

`emailsViteConfig` is the `emailStyles` plugin and a library build of `src/index.ts` into one `dist/index.js` that imports
only `react` and `react-dom` (`config: {...}` adds to or changes it). `pikku-react-email build` compiles the paraglide
messages, builds with Vite and writes the declarations; `watch` does the same on change and is what `pikku dev` runs.
`pikku all` runs the package's `build`, renders every email with its `samples` and writes
`.pikku/email/pikku-emails-meta.gen.json`. The app sends through `TemplateEmailService` from `@pikku/core/services`, which
takes the built emails module.

`@pikku/react-email/dev` (`reloadingRender`) is for `pikku dev`: the transport it passes in re-imports the built file when it
changed. Nothing that ships imports it.

`theme` is the project's Tailwind theme stylesheet. A relative path is resolved against the Vite root. `@custom-variant` rules and the `.dark` block are ignored: an email is rendered with the light theme.

The plugin rewrites `.tsx` files under the Vite root:

```tsx
<Button className="rounded-lg bg-primary px-6 py-3">Sign in</Button>
```

is built as the same element with a `style` object. A `style` written on the element wins over its classes.

## What is refused

The build fails, naming the file and line, on:

- a class Tailwind does not know;
- a class that cannot be an inline style, such as `hover:underline` or `md:text-lg`;
- a `className` that is not a literal string or a choice between literal strings. This includes `cn()`, `clsx()`,
  assembled strings and a `className` passed through from a prop;
- a `className` beside a spread (`{...props}`), or beside a `style` that is not an object in braces.

```tsx
// accepted
<Text className={urgent ? 'font-bold' : 'text-base'} />
// refused
<Text className={cn('text-base', urgent && 'font-bold')} />
```

## Your own components

`className` becomes `style` on whatever element it is written on. A component of your own that is given a `className`
must accept `style` and pass it on to an element. The plugin cannot check this: a component that ignores `style` loses
the classes without an error.

## `@pikku/react-email/messages`

`compileMessages(root, outdir = join(root, 'src/paraglide'))` compiles the project's paraglide messages
(`<root>/project.inlang`) the way `pikku-react-email build`, `compile` and `watch` do, for a caller that needs them
without the bin. It returns `{ outdir, locales }`, or `null` when there is no `project.inlang`. `@inlang/paraglide-js` is
an optional peer, found from `<root>/package.json`; without it the call throws an error naming it.

```ts
import { compileMessages } from '@pikku/react-email/messages'

await compileMessages(process.cwd())
```

## `pikku dev`

There is no dev loader: the app always renders the built `dist/index.js`. `pikku dev` runs the package's `watch` script, and
passes the email transport a `renderTemplate` (from `@pikku/react-email/dev`) that imports the built file again when it
changed, so an edit shows on the next send and what is sent is what ships.
