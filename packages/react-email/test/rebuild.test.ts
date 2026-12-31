import assert from 'node:assert'
import {
  mkdirSync,
  readFileSync,
  mkdtempSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawn, type ChildProcess } from 'node:child_process'
import { createInterface } from 'node:readline'
import { build } from 'vite'
import { loadPeer } from '../src/peer.js'

const here = dirname(fileURLToPath(import.meta.url))
// inside the package, so that react, react-email and vite resolve as they do for a project
const root = mkdtempSync(join(here, '..', '.dev-test-'))
const src = join(root, 'src')
const messages = join(root, 'messages')

type Email = { subject: string; html: string }
type Module = { renderEmail: (data: { name: string }) => Email }

const put = (file: string, content: string) => {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, content)
}

const theme = (primary: string) =>
  `:root { --primary: ${primary}; }\n@theme inline { --color-primary: var(--primary); }\n`
const component = (
  heading: string
) => `import { Heading } from '@pikku/react-email'
import { subject } from './messages.js'
export const subjectOf = subject
export const Welcome = ({ name }: { name: string }) => (
  <div className="bg-primary p-4">
    <Heading>${heading}, {name}</Heading>
  </div>
)
`
const messageModule = (text: string) =>
  `export const subject = () => ${JSON.stringify(text)}\n`
const entry = `import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Welcome, subjectOf } from './welcome.js'
export const renderEmail = ({ name }: { name: string }) => ({
  subject: subjectOf(),
  html: '<!DOCTYPE html>' + renderToStaticMarkup(createElement(Welcome, { name })),
})
`
const viteConfig = `import { emailStyles } from ${JSON.stringify(
  pathToFileURL(join(here, '../src/vite.ts')).href
)}
import { defineConfig } from 'vite'
export default defineConfig({
  resolve: { alias: { '@pikku/react-email': ${JSON.stringify(join(here, '../src/index.ts'))} } },
  plugins: [emailStyles({ theme: 'theme.css' })],
  build: {
    minify: false,
    lib: { entry: 'src/index.ts', formats: ['es'] },
    rollupOptions: {
      external: (id) => /^react(-dom)?(\\/|$)/.test(id),
      output: { entryFileNames: '[name].js' },
    },
  },
})
`

const writeProject = (heading: string, primary: string, subject: string) => {
  put(join(root, 'theme.css'), theme(primary))
  put(join(src, 'welcome.tsx'), component(heading))
  put(join(src, 'messages.ts'), messageModule(subject))
  put(join(src, 'index.ts'), entry)
  put(join(root, 'vite.config.ts'), viteConfig)
  put(
    join(root, 'tsconfig.json'),
    JSON.stringify({ compilerOptions: { jsx: 'react-jsx', module: 'esnext' } })
  )
  put(join(root, 'package.json'), '{"type":"module"}')
}

const outDir = join(root, 'dist')
const rebuild = () =>
  build({
    root,
    logLevel: 'silent',
    // a rebuild writes over the last one, as the project's watch build does
    build: { outDir, emptyOutDir: false },
  })

/**
 * What a project's dev service does, in a process of its own (the runtime the
 * app runs in, not the test runner): the built file is imported again when it
 * changed. Each line on stdin renders once and answers with a JSON line.
 */
const reloadingScript = (file: string) => `
import { createInterface } from 'node:readline'
import { statSync } from 'node:fs'
const file = ${JSON.stringify(file)}
let key = ''
let loaded
let imports = 0
for await (const line of createInterface({ input: process.stdin })) {
  const { mtimeMs, size } = statSync(file)
  const now = mtimeMs + '-' + size
  if (now !== key) {
    loaded = await import(file + '?v=' + now)
    key = now
    imports++
  }
  console.log(JSON.stringify({ html: loaded.renderEmail({ name: 'Ada' }).html, imports }))
}
`

const reloading = () => {
  const script = join(root, 'reloading.mjs')
  writeFileSync(script, reloadingScript(join(outDir, 'index.js')))
  const child = spawn(process.execPath, [script], {
    stdio: ['pipe', 'pipe', 'inherit'],
  })
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  children.push(child)
  return {
    render: async (): Promise<{ html: string; imports: number }> => {
      child.stdin.write('render\n')
      return JSON.parse((await lines.next()).value)
    },
  }
}
const children: ChildProcess[] = []

before(() => writeProject('Welcome', '#123456', 'Hello'))
after(() => {
  children.forEach((child) => child.kill())
  rmSync(root, { recursive: true, force: true })
})

describe('an email package that is rebuilt while the app runs', () => {
  test('the next render is the edited email, and an unchanged build is not imported again', async () => {
    writeProject('Welcome', '#123456', 'Hello')
    await rebuild()
    const app = reloading()
    const first = (await app.render()).html
    assert.ok(first.includes('Welcome, Ada'), first)
    assert.ok(first.includes('background-color:#123456'), first)
    assert.ok(!first.includes('className'), first)
    await app.render()
    assert.equal(
      (await app.render()).imports,
      1,
      'nothing changed, nothing is imported again'
    )

    writeProject('Good to see you', '#123456', 'Hello')
    await rebuild()
    const second = (await app.render()).html
    assert.ok(second.includes('Good to see you, Ada'), second)
    assert.ok(!second.includes('Welcome, Ada'), second)
    assert.equal((await app.render()).imports, 2)
  })

  test('an edited theme shows after the rebuild', async () => {
    writeProject('Welcome', '#123456', 'Hello')
    await rebuild()
    const app = reloading()
    await app.render()
    put(join(root, 'theme.css'), theme('#abcdef'))
    await rebuild()
    const html = (await app.render()).html
    assert.ok(html.includes('#abcdef') && !html.includes('#123456'), html)
  })

  test('without the reload the edit is not seen, so the checks above are about the reload', async () => {
    writeProject('Welcome', '#123456', 'Hello')
    await rebuild()
    const kept = (await import(
      `${join(outDir, 'index.js')}?never-reloaded`
    )) as Module
    writeProject('Changed since the import', '#123456', 'Hello')
    await rebuild()
    assert.ok(
      !kept
        .renderEmail({ name: 'Ada' })
        .html.includes('Changed since the import')
    )
  })

  test('a rebuild keeps the last output in place while it runs, so the build is never missing', async () => {
    writeProject('Welcome', '#123456', 'Hello')
    await rebuild()
    const build = rebuild()
    statSync(join(outDir, 'index.js'))
    await build
    statSync(join(outDir, 'index.js'))
  })
})

describe('a missing optional peer', () => {
  test('is named, with what to do about it', async () => {
    await assert.rejects(
      loadPeer(
        'oxc-parser',
        () => import('oxc-parser-that-is-not-there' as string),
        'emailStyles'
      ),
      (error: Error) =>
        /emailStyles needs "oxc-parser"/.test(error.message) &&
        /devDependency/.test(error.message)
    )
  })

  test('another failure is passed on as it is', async () => {
    await assert.rejects(
      loadPeer('vite', () => Promise.reject(new Error('boom')), 'emailStyles'),
      /^Error: boom$/
    )
  })
})
