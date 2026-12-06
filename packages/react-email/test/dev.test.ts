import assert from 'node:assert'
import {
  mkdirSync,
  readFileSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'vite'
import { createEmailSource } from '../src/dev.js'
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
const touch = (file: string) => {
  const later = new Date(Date.now() + 5000)
  utimesSync(file, later, later)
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

const buildProject = async (tag: string) => {
  const outDir = join(root, 'dist')
  await build({
    root,
    logLevel: 'silent',
    build: { outDir, emptyOutDir: true },
  })
  return (await import(
    `${pathToFileURL(join(outDir, 'index.js')).href}?${tag}`
  )) as Module
}

const sources: { close(): Promise<void> }[] = []
const open = (
  generated?: Parameters<typeof createEmailSource>[0]['generated']
) => {
  const source = createEmailSource<Module>({ root, generated })
  sources.push(source)
  return source
}

before(() => writeProject('Welcome', '#123456', 'Hello'))
after(async () => {
  await Promise.all(sources.map((source) => source.close()))
  rmSync(root, { recursive: true, force: true })
})

describe('the dev email source', () => {
  test('renders an edited email on the next call, without a restart', async () => {
    writeProject('Welcome', '#123456', 'Hello')
    const source = open()
    const first = (await source.load()).renderEmail({ name: 'Ada' })
    assert.ok(first.html.includes('Welcome, Ada'), first.html)
    assert.ok(first.html.includes('#123456'), first.html)
    assert.ok(!first.html.includes('className'), first.html)

    writeProject('Good to see you', '#123456', 'Hello')
    const second = (await source.load()).renderEmail({ name: 'Ada' })
    assert.ok(second.html.includes('Good to see you, Ada'), second.html)
    assert.ok(!second.html.includes('Welcome, Ada'), second.html)
  })

  test('picks up an edited theme with the same style plugin', async () => {
    writeProject('Welcome', '#123456', 'Hello')
    const source = open()
    await source.load()
    put(join(root, 'theme.css'), theme('#abcdef'))
    const html = (await source.load()).renderEmail({ name: 'Ada' }).html
    assert.ok(html.includes('#abcdef') && !html.includes('#123456'), html)
  })

  test('regenerates what is built from the messages when they change', async () => {
    writeProject('Welcome', '#123456', 'Hello')
    put(join(messages, 'en.json'), '{"subject":"Hello"}')
    let runs = 0
    const source = open({
      watch: 'messages',
      run: () => {
        runs++
        const { subject } = JSON.parse(
          readFileSync(join(messages, 'en.json'), 'utf8')
        )
        put(join(src, 'messages.ts'), messageModule(subject))
      },
    })
    assert.equal(
      (await source.load()).renderEmail({ name: 'A' }).subject,
      'Hello'
    )
    await source.load()
    assert.equal(runs, 1, 'nothing changed, nothing is regenerated')

    put(join(messages, 'en.json'), '{"subject":"Bonjour"}')
    touch(join(messages, 'en.json'))
    assert.equal(
      (await source.load()).renderEmail({ name: 'A' }).subject,
      'Bonjour'
    )
    assert.equal(runs, 2)
  })

  test('renders the same HTML as the production build', async () => {
    writeProject('Welcome', '#123456', 'Hello')
    const built = await buildProject('parity')
    const dev = (await open().load()).renderEmail({ name: 'Ada' })
    const prod = built.renderEmail({ name: 'Ada' })
    assert.equal(dev.html, prod.html)
    assert.equal(dev.subject, prod.subject)
    assert.ok(dev.html.includes('background-color:#123456'), dev.html)
  })

  test('a parity check that fails when the two paths drift', async () => {
    writeProject('Welcome', '#123456', 'Hello')
    const built = await buildProject('drift')
    put(join(src, 'welcome.tsx'), component('Changed since the build'))
    const dev = (await open().load()).renderEmail({ name: 'Ada' })
    assert.notEqual(dev.html, built.renderEmail({ name: 'Ada' }).html)
  })

  test('a generation that failed is tried again on the next load', async () => {
    writeProject('Welcome', '#123456', 'Hello')
    put(join(messages, 'en.json'), '{"subject":"Hello"}')
    let runs = 0
    const source = open({
      watch: 'messages',
      run: () => {
        runs++
        if (runs === 1) throw new Error('compile failed')
      },
    })
    await assert.rejects(source.load(), /compile failed/)
    await source.load()
    assert.equal(runs, 2, 'the failed run is not marked as done')
    await source.load()
    assert.equal(runs, 2, 'a run that worked is not repeated')
  })

  test('a Vite config that was broken is read again once it is fixed', async () => {
    writeProject('Welcome', '#123456', 'Hello')
    put(join(root, 'vite.config.ts'), 'export default {{ not valid')
    const source = open()
    await assert.rejects(source.load())
    put(join(root, 'vite.config.ts'), viteConfig)
    const email = (await source.load()).renderEmail({ name: 'Ada' })
    assert.ok(email.html.includes('Welcome, Ada'), email.html)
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
      loadPeer(
        'vite',
        () => Promise.reject(new Error('boom')),
        'createEmailSource'
      ),
      /^Error: boom$/
    )
  })
})
