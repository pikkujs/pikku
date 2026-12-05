# @pikku/emails

Build tooling for emails written in React: a Vite plugin that turns `className` into inline styles with the project
theme. Email clients ignore most stylesheets, and with this neither Tailwind nor a stylesheet is needed when an email
is sent.

## Install

```bash
npm install -D @pikku/emails vite react-email@6.11.19
```

`react-email` is pinned to that exact version.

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
