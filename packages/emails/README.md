# @pikku/emails

Everything an email written in React needs, in one package: the `react-email` components, a text helper, a Vite plugin
that turns `className` into inline styles with the project theme, and a dev loader that renders emails from source.
Email clients ignore most stylesheets, and with this neither Tailwind nor a stylesheet is needed when an email is sent.

## Install

```bash
npm install @pikku/emails react react-dom
npm install -D vite oxc-parser magic-string @types/react
```

`@pikku/emails` depends on `react-email` (pinned to `6.11.19`) and `html-to-text`, so a project lists neither.
`react` and `react-dom` are peer dependencies: the project lists them, so there is one copy of React. `vite`,
`oxc-parser` and `magic-string` are optional peers, needed only to build or preview emails, so a production install
does not need them.

## Components and text

```tsx
import { Button, Heading, render, toText } from '@pikku/emails'
```

The root entry re-exports everything `react-email` exports, and adds `toText(html)`, the plain-text alternative of an
email. It imports none of `vite`, `oxc-parser` or `magic-string`.

## Usage

```javascript
// packages/emails/vite.config.mjs
import { emailStyles } from '@pikku/emails/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [emailStyles({ theme: '../theme/theme.css' })],
})
```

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

## Rendering from source in `pikku dev`

`createEmailSource` from `@pikku/emails/dev` loads a project's emails from source through Vite's SSR loader, with the
project's own Vite config, so an edited email, message or theme shows on the next send without a restart. Production
sends use the built package.
