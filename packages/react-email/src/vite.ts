import { readFileSync } from 'node:fs'
import { relative, resolve, sep } from 'node:path'
import { createElement } from 'react'
import { loadPeer } from './peer.js'
import { pixelBasedPreset, render, Tailwind } from 'react-email'

export interface EmailStylesOptions {
  /** Path of the project's theme stylesheet, relative to the Vite root. */
  theme: string
}

interface TransformContext {
  error(message: string): never
  addWatchFile(file: string): void
}

type Style = Record<string, string>
type Fail = (message: string) => never

const emailTheme = (css: string): string =>
  css.replace(/@custom-variant[^;]*;/g, '').replace(/^\.dark\s*\{[^}]*\}/m, '')

const camelCase = (property: string): string =>
  property.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase())

/** Opaque colours as hex, and translucent ones as `rgba()`: email clients drop a four-value `rgb()`. */
const emailColours = (value: string): string =>
  value
    .replace(
      /rgb\((\d+),\s*(\d+),\s*(\d+)\)/g,
      (_, ...channels: string[]) =>
        '#' +
        channels
          .slice(0, 3)
          .map((channel) => Number(channel).toString(16).padStart(2, '0'))
          .join('')
    )
    .replace(/rgb\(([^(),]+,[^(),]+,[^(),]+,[^(),]+)\)/g, 'rgba($1)')

/** The declarations of a style attribute: a `;` inside brackets or quotes ends none. */
const declarationsOf = (style: string): string[] => {
  const found: string[] = []
  let depth = 0
  let quote = ''
  let current = ''
  for (const char of style) {
    if (quote) quote = char === quote ? '' : quote
    else if (char === '"' || char === "'") quote = char
    else if (char === '(') depth++
    else if (char === ')') depth--
    else if (char === ';' && !depth) {
      found.push(current)
      current = ''
      continue
    }
    current += char
  }
  return [...found, current].filter((declaration) => declaration.trim())
}

/** A shorthand has fewer words than what it covers (`margin`, `margin-bottom`) and must come first. */
const words = (declaration: string): number =>
  declaration.slice(0, declaration.indexOf(':')).trim().split('-').length

const unescapeAttribute = (value: string): string =>
  value
    .replaceAll('&quot;', '"')
    .replaceAll('&#x27;', "'")
    .replaceAll('&amp;', '&')

const compile = async (
  classes: string,
  theme: string
): Promise<Style | null> => {
  let html: string
  try {
    html = await render(
      createElement(
        Tailwind,
        { theme, config: { presets: [pixelBasedPreset] } } as never,
        createElement('div', { className: classes })
      )
    )
  } catch {
    return null
  }
  const tag = /<div[^>]*>/.exec(html)?.[0] ?? ''
  if (/ class="/.test(tag)) return null
  const declarations = unescapeAttribute(
    / style="([^"]*)"/.exec(tag)?.[1] ?? ''
  )
  return Object.fromEntries(
    declarationsOf(declarations)
      .sort((a, b) => words(a) - words(b))
      .map((declaration) => {
        const colon = declaration.indexOf(':')
        return [
          camelCase(declaration.slice(0, colon).trim()),
          emailColours(declaration.slice(colon + 1).trim()),
        ]
      })
  )
}

const lines = (text: string): number => text.split('\n').length - 1

const elementsOf = (program: unknown): any[] => {
  const found: any[] = []
  const walk = (node: any): void => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) return node.forEach(walk)
    if (node.type === 'JSXOpeningElement') found.push(node)
    Object.values(node).forEach(walk)
  }
  walk(program)
  return found
}

/** Every module specifier a file imports or re-exports, with where it starts. */
const importsOf = (program: unknown): { source: string; start: number }[] => {
  const found: { source: string; start: number }[] = []
  const walk = (node: any): void => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) return node.forEach(walk)
    const source = node.source
    if (
      (node.type === 'ImportDeclaration' ||
        node.type === 'ExportAllDeclaration' ||
        node.type === 'ExportNamedDeclaration' ||
        node.type === 'ImportExpression') &&
      source?.type === 'Literal' &&
      typeof source.value === 'string'
    ) {
      found.push({ source: source.value, start: node.start })
    }
    Object.values(node).forEach(walk)
  }
  walk(program)
  return found
}

/**
 * Turns `className` in `.tsx` files into an inline `style` at build time, using
 * Tailwind and the project theme, so that neither runs when an email is sent. A
 * class that cannot be an inline style fails the build.
 */
export const emailStyles = ({ theme }: EmailStylesOptions) => {
  let root = process.cwd()
  let themeFile = resolve(root, theme)
  const compiled = new Map<string, Promise<Style | null>>()

  const styleOf = (classes: string, css: string) => {
    const key = `${css}\0${classes}`
    let style = compiled.get(key)
    if (!style) {
      style = compile(classes, css)
      compiled.set(key, style)
    }
    return style
  }

  const literalStyle = async (classes: string, css: string, fail: Fail) => {
    for (const name of classes.split(/\s+/).filter(Boolean)) {
      const style = await styleOf(name, css)
      if (!style || Object.keys(style).length === 0) {
        fail(
          `"${name}" cannot be used in an email: it is unknown, or cannot be an inline style`
        )
      }
    }
    return JSON.stringify((await styleOf(classes, css)) ?? {})
  }

  return {
    name: 'pikku:email-styles',
    enforce: 'pre' as const,

    configResolved(config: { root: string }) {
      root = config.root.replaceAll('/', sep)
      themeFile = resolve(root, theme)
    },

    async transform(this: TransformContext, code: string, id: string) {
      const file = id.split('?')[0]!.replaceAll('/', sep)
      if (
        !/\.[cm]?[jt]sx?$/.test(file) ||
        !file.startsWith(root + sep) ||
        file.includes(`${sep}node_modules${sep}`)
      ) {
        return undefined
      }
      const mentionsLibrary =
        /["'](?:react-email|@react-email\/[^"']*)["']/.test(code)
      const styled = file.endsWith('.tsx') && code.includes('className')
      if (!mentionsLibrary && !styled) return undefined
      if (styled) this.addWatchFile(themeFile)

      // loaded here: oxc-parser and magic-string are optional peers, needed only to build an email
      const [{ parseSync }, { default: MagicString }] = await Promise.all([
        loadPeer('oxc-parser', () => import('oxc-parser'), 'emailStyles'),
        loadPeer('magic-string', () => import('magic-string'), 'emailStyles'),
      ])
      const { program, errors } = parseSync(file, code)
      if (errors.length) this.error(errors[0]!.message)

      if (mentionsLibrary) {
        for (const { source, start } of importsOf(program)) {
          if (source !== 'react-email' && !source.startsWith('@react-email/'))
            continue
          this.error(
            `${relative(root, file)}:${lines(code.slice(0, start)) + 1} imports from "${source}": import email components and their types from "@pikku/react-email", the only place a project's emails take them from`
          )
        }
      }
      if (!styled) return undefined
      const css = emailTheme(readFileSync(themeFile, 'utf8'))

      const output = new MagicString(code)
      for (const element of elementsOf(program)) {
        const attribute = (name: string) =>
          element.attributes.find(
            (a: any) => a.type === 'JSXAttribute' && a.name.name === name
          )
        const className = attribute('className')
        if (!className?.value) continue

        const line = lines(code.slice(0, className.start)) + 1
        const fail: Fail = (message) =>
          this.error(`${relative(root, file)}:${line} ${message}`)
        const source = (node: { start: number; end: number }) =>
          code.slice(node.start, node.end)

        const valueOf = async (node: any): Promise<string> => {
          if (node.type === 'Literal' && typeof node.value === 'string') {
            return literalStyle(node.value, css, fail)
          }
          if (node.type === 'TemplateLiteral' && !node.expressions.length) {
            return literalStyle(node.quasis[0].value.cooked, css, fail)
          }
          if (node.type === 'ConditionalExpression') {
            return `${source(node.test)} ? ${await valueOf(node.consequent)} : ${await valueOf(node.alternate)}`
          }
          if (node.type === 'ParenthesizedExpression') {
            return `(${await valueOf(node.expression)})`
          }
          return fail(
            `className must be a literal string or a choice between literal strings, not ${source(node)}`
          )
        }

        if (
          element.attributes.some((a: any) => a.type === 'JSXSpreadAttribute')
        )
          fail(
            'className cannot be used beside a spread: a style the spread holds would replace the classes, or be replaced by them. Pass the props by name'
          )

        let value = await valueOf(
          className.value.type === 'JSXExpressionContainer'
            ? className.value.expression
            : className.value
        )
        const own = attribute('style')
        let removed = lines(source(className))
        if (own) {
          if (own.value?.type !== 'JSXExpressionContainer') {
            fail(
              `style must be an object in braces, not ${own.value ? source(own.value) : 'a bare attribute'}`
            )
          }
          value = `{ ...(${value}), ...(${source(own.value.expression)}) }`
          removed += lines(source(own))
          output.remove(own.start, own.end)
        }
        // keeps every later line where it was, for errors and editing tools
        const padding = '\n'.repeat(Math.max(0, removed - lines(value)))
        output.overwrite(
          className.start,
          className.end,
          `style={${value}}${padding}`
        )
      }

      return {
        code: output.toString(),
        map: output.generateMap({ hires: true }),
      }
    },
  }
}

export interface EmailsViteConfigOptions extends EmailStylesOptions {
  /** Anything of the Vite config to add or change; objects are merged, arrays are appended to. */
  config?: Record<string, unknown>
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

const merge = (
  base: Record<string, unknown>,
  extra: Record<string, unknown>
): Record<string, unknown> => {
  const merged = { ...base }
  for (const [key, value] of Object.entries(extra)) {
    const existing = merged[key]
    merged[key] =
      isObject(existing) && isObject(value)
        ? merge(existing, value)
        : Array.isArray(existing) && Array.isArray(value)
          ? [...existing, ...value]
          : value
  }
  return merged
}

/**
 * The Vite config of a project's emails package: the style plugin, and a build
 * of `src/index.ts` into one `dist/index.js` that imports only react and
 * react-dom. The components and this package are bundled in, so nothing else is
 * installed where the emails run. `emptyOutDir` stays off, so `dist` is never
 * empty while the watch build rewrites it.
 *
 * ```js
 * // packages/emails/vite.config.mjs
 * import { emailsViteConfig } from '@pikku/react-email/vite'
 * export default emailsViteConfig({ theme: '../theme/theme.css' })
 * ```
 */
export const emailsViteConfig = ({
  theme,
  config = {},
}: EmailsViteConfigOptions) =>
  merge(
    {
      plugins: [emailStyles({ theme })],
      build: {
        target: 'es2022',
        minify: false,
        emptyOutDir: false,
        lib: { entry: 'src/index.ts', formats: ['es'] },
        rollupOptions: {
          external: (id: string) =>
            /^react(-dom)?(\/|$)/.test(id) || id.startsWith('node:'),
          output: { entryFileNames: '[name].js' },
        },
      },
    },
    config
  )
