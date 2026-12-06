/**
 * A project whose emails are React components in a workspace package, built,
 * generated, type-checked and run for real:
 *
 *   1. the emails package builds with @pikku/react-email/vite: classes become inline
 *      styles with the theme's colours, and no className or Tailwind is left
 *   2. a class that cannot be an inline style fails that build, naming the file
 *   3. pikku all and tsc pass on the project
 *   4. a template that does not exist, or the wrong data, fails tsc, and the
 *      email `pikku examples add transactional-email` writes builds and renders
 *   5. under `pikku dev`, a request that sends a template reaches the dev
 *      server's own email service rendered. That service logs and sends nothing.
 *      The emails watch build rebuilds an edited email, and the next send is the edit
 *      (and is not, with the reload taken away).
 *   6. a config that still sets emailTemplatesDir is refused
 */
import { spawn, spawnSync } from 'node:child_process'
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, '../..')
const emails = join(here, 'packages/emails')
const PIKKU = join(repoRoot, 'packages/cli/dist/bin/pikku.js')
const TSC = join(repoRoot, 'node_modules/.bin/tsc')
const PORT = 4198

const written = new Set()
const write = (file, content) => {
  written.add(file)
  writeFileSync(file, content)
}
const cleanUp = () => {
  for (const file of written) rmSync(file, { force: true })
}

const fail = (message, output = '') => {
  cleanUp()
  console.error(output)
  console.error(`✗ ${message}`)
  process.exit(1)
}
const pass = (message) => console.log(`✓ ${message}`)

const run = (command, args, cwd = here) => {
  const result = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  return { ok: result.status === 0, output: result.stdout + result.stderr }
}
const must = (message, command, args, cwd) => {
  const result = run(command, args, cwd)
  if (!result.ok) fail(`${message} failed`, result.output)
  return result.output
}

rmSync(join(here, '.pikku'), { recursive: true, force: true })
rmSync(join(emails, 'dist'), { recursive: true, force: true })

must('building the emails package', 'bun', ['run', 'build'], emails)
const built = readFileSync(join(emails, 'dist/index.js'), 'utf8')
if (!built.includes('#123456') || /className|tailwind/i.test(built)) {
  fail('the built email does not carry inline theme styles only', built)
}
pass('classes are inline styles with the theme colours after the build')

// only react is installed in production: react-email and @pikku/react-email are bundled in, without the build tooling
const imported = [
  ...built.matchAll(
    /(?:^|\n)\s*(?:import|export)\b[^;]*?from\s+["']([^"']+)["']/g
  ),
].map((match) => match[1])
const unexpected = imported.filter((id) => !/^react(-dom)?(\/|$)/.test(id))
if (
  unexpected.length ||
  /prismjs|tailwindcss|css-tree|esbuild|socket\.io|@react-email\/render/.test(
    built
  )
) {
  fail(
    `the built emails import more than react: ${unexpected.join(', ')}`,
    built.slice(0, 2000)
  )
}
pass('the built emails import only react and react-dom')

const source = join(emails, 'src/welcome.tsx')
const original = readFileSync(source, 'utf8')
let refused
try {
  writeFileSync(source, original.replace('rounded-lg', 'hover:underline'))
  refused = run('bun', ['run', 'build'], emails)
} finally {
  writeFileSync(source, original)
}
if (refused.ok || !/welcome\.tsx:\d+ "hover:underline"/.test(refused.output)) {
  fail('a class that cannot be inline did not fail the build', refused.output)
}
pass('a class that cannot be an inline style fails the build')
// the components are @pikku/react-email's API: a direct import of react-email fails the build
try {
  writeFileSync(
    source,
    original.replace("from '@pikku/react-email'", "from 'react-email'")
  )
  refused = run('bun', ['run', 'build'], emails)
} finally {
  writeFileSync(source, original)
}
if (
  refused.ok ||
  !/welcome\.tsx:\d+ imports from "react-email".*@pikku\/react-email/.test(
    refused.output
  )
) {
  fail('a direct import of react-email did not fail the build', refused.output)
}
pass('an import of react-email instead of @pikku/react-email fails the build')
must('rebuilding the emails package', 'bun', ['run', 'build'], emails)

must('pikku all', 'node', [PIKKU, 'all'])
must('tsc', TSC, ['--noEmit'])
pass('the project generates and type-checks')

// pikku all built the emails package and described it, and a second run keeps what it wrote
const metaFile = join(here, '.pikku/email/pikku-emails-meta.gen.json')
const readMeta = () => JSON.parse(readFileSync(metaFile, 'utf8'))
const meta = readMeta()
if (
  meta.package !== 'packages/emails' ||
  JSON.stringify(meta.templates.welcome?.variables) !==
    JSON.stringify(['appUrl', 'name']) ||
  !meta.templates.welcome?.locales.en?.subject
) {
  fail('pikku all did not describe the emails', JSON.stringify(meta, null, 2))
}
must('pikku all (again)', 'node', [PIKKU, 'all'])
if (JSON.stringify(readMeta()) !== JSON.stringify(meta)) {
  fail('a second pikku all changed or lost the emails meta')
}
pass(
  'pikku all builds the emails package and writes .pikku/email/pikku-emails-meta.gen.json'
)

// an email that does not render fails pikku all, naming the email and the language
const brokenSource = join(emails, 'src/welcome.tsx')
const brokenOriginal = readFileSync(brokenSource, 'utf8')
try {
  writeFileSync(
    brokenSource,
    brokenOriginal.replace(
      '<Heading>Welcome, {name}</Heading>',
      "{(() => { throw new Error('broken on purpose') })()}"
    )
  )
  const broken = run('node', [PIKKU, 'all'])
  if (
    broken.ok ||
    !/The email "welcome" does not render in "en" with its sample: broken on purpose/.test(
      broken.output
    )
  ) {
    fail('an email that does not render did not fail pikku all', broken.output)
  }
} finally {
  writeFileSync(brokenSource, brokenOriginal)
}
must('pikku all (fixed)', 'node', [PIKKU, 'all'])
pass(
  'an email that does not render fails pikku all, naming the email and the language'
)

// the email the CLI's own example writes, registered as its steps say
const types = join(emails, 'src/types.ts')
const index = join(emails, 'src/index.ts')
const samples = join(emails, 'src/samples.ts')
const kept = [types, index, samples].map((file) => [
  file,
  readFileSync(file, 'utf8'),
])
const generated = [
  join(emails, 'src/order-confirmation.tsx'),
  join(here, 'src/functions/send-order-confirmation.function.ts'),
]
for (const file of generated) written.add(file)
// a failure exits the process, which no `finally` outlives
const restore = () => {
  for (const [file, content] of kept) writeFileSync(file, content)
  for (const file of generated) rmSync(file, { force: true })
}
process.on('exit', restore)
{
  // added to a project of its own, then brought over: `examples add` reads every
  // directory under a project's root, which here would include the workspace links
  const scratch = join(here, '.work')
  rmSync(scratch, { recursive: true, force: true })
  mkdirSync(scratch, { recursive: true })
  for (const file of ['pikku.config.json', 'tsconfig.json']) {
    copyFileSync(join(here, file), join(scratch, file))
  }
  writeFileSync(join(scratch, 'package.json'), '{"type":"module"}')
  must(
    'pikku examples add',
    'node',
    [
      PIKKU,
      'examples',
      'add',
      '--name',
      'transactional-email',
      '--entity',
      'order-confirmation',
    ],
    scratch
  )
  for (const [from, to] of [
    ['packages/emails/src/order-confirmation.tsx', generated[0]],
    ['src/functions/send-order-confirmation.function.ts', generated[1]],
  ]) {
    copyFileSync(join(scratch, from), to)
  }
  rmSync(scratch, { recursive: true, force: true })
  writeFileSync(
    types,
    kept[0][1].replace(
      'export type EmailTemplates = {',
      "export type EmailTemplates = {\n  'order-confirmation': { firstName: string }"
    )
  )
  writeFileSync(
    samples,
    kept[2][1]
      .replace('export const samples', 'export const samples')
      .replace(
        /welcome: \{[^\n]*\},?\n/,
        (line) => `${line}  'order-confirmation': { firstName: 'Ada' },\n`
      )
  )
  // the steps the example prints: register it in index.ts
  writeFileSync(
    index,
    `import * as orderConfirmation from './order-confirmation.js'
${kept[1][1]}`.replace(
      'const templates: { [N in EmailName]: Entry<N> } = {',
      `const templates: { [N in EmailName]: Entry<N> } = {
  'order-confirmation': {
    body: (data) => createElement(orderConfirmation.OrderConfirmation, data),
    subject: () => orderConfirmation.subject(),
  },`
    )
  )
  must('building the example email', 'bun', ['run', 'build'], emails)
  must('pikku all with the example', 'node', [PIKKU, 'all'])
  must('tsc with the example', TSC, ['--noEmit'])
  const { renderEmail } = await import(
    `${pathToFileURL(join(emails, 'dist/index.js')).href}?example`
  )
  const { html } = renderEmail({
    name: 'order-confirmation',
    data: { firstName: 'Ada' },
  })
  if (!html.includes('Ada') || /className/.test(html)) {
    fail('the example email does not render', html)
  }
}
process.off('exit', restore)
restore()
must('pikku all', 'node', [PIKKU, 'all'])
pass(
  'the email `pikku examples add transactional-email` writes builds, type-checks and renders'
)

for (const [what, template] of [
  ['a template that does not exist', "{ name: 'nope', data: {} }"],
  ['the wrong data', "{ name: 'welcome', data: { name: 'Ada' } }"],
]) {
  const file = join(here, 'src/refused.ts')
  write(
    file,
    `import type { SingletonServices } from '../types/application-types.d.js'

export const send = async ({ emailService }: SingletonServices) => {
  await emailService.send({ to: 'a@example.invalid', template: ${template} })
}
`
  )
  const result = run(TSC, ['--noEmit'])
  rmSync(file)
  if (result.ok || !result.output.includes('src/refused.ts')) {
    fail(`sending ${what} type-checks`, result.output)
  }
  pass(`sending ${what} fails tsc`)
}

const { renderEmail } = await import(
  pathToFileURL(join(emails, 'dist/index.js')).href
)
const expected = renderEmail({
  name: 'welcome',
  data: { name: 'Ada', appUrl: 'https://example.invalid/app' },
})
if (!expected.html.includes('background-color:#123456')) {
  fail('the rendered email has no inline theme colour', expected.html)
}

const welcome = join(emails, 'src/welcome.tsx')
const welcomeOriginal = readFileSync(welcome, 'utf8')
const builtEmails = join(here, 'src/lib/built-emails.ts')
const builtEmailsOriginal = readFileSync(builtEmails, 'utf8')
const edit = 'Edited while pikku dev runs'
// the log carries lengths only: the heading's `Welcome,` became `${edit}:`
const grew = edit.length + 1 - 'Welcome,'.length
const restoreDev = () => {
  writeFileSync(welcome, welcomeOriginal)
  writeFileSync(builtEmails, builtEmailsOriginal)
}
process.on('exit', restoreDev)

/**
 * `pikku dev`, which runs the emails package's watch script itself. The first send is the
 * built email; then the source is edited, the watch build rewrites dist, and
 * the next send is returned. With `reload: false` the service never re-reads
 * the build, as if the cache-busting import were missing.
 */
const devSends = async ({ reload }) => {
  if (!reload) {
    // the key never changes, so the first import is kept for good
    writeFileSync(
      builtEmails,
      builtEmailsOriginal.replace(
        'const { mtimeMs, size } = statSync(file)',
        'statSync(file)\n      const mtimeMs = 0\n      const size = 0'
      )
    )
  }
  const server = spawn('node', [PIKKU, 'dev', '--port', String(PORT)], {
    cwd: here,
    detached: true,
  })
  let log = ''
  for (const stream of [server.stdout, server.stderr])
    stream.on('data', (data) => (log += data))
  const stop = () => {
    for (const child of [server]) {
      try {
        process.kill(-child.pid, 'SIGKILL')
      } catch {}
    }
  }
  process.on('exit', stop)

  const until = async (what, check) => {
    const deadline = Date.now() + 90_000
    while (Date.now() < deadline) {
      const value = await check()
      if (value) return value
      if (server.exitCode !== null) fail(`pikku dev exited before ${what}`, log)
      await new Promise((done) => setTimeout(done, 250))
    }
    stop()
    fail(`timed out waiting for ${what}`, log)
  }
  const send = () =>
    fetch(`http://localhost:${PORT}/welcome`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'ada@example.invalid', name: 'Ada' }),
    }).catch(() => undefined)
  const nextSent = (already) =>
    until('the send to be logged', () => {
      const lines = log
        .split('\n')
        .filter((line) => line.includes('"this email was sent"'))
      return (
        lines.length > already &&
        JSON.parse(lines.at(-1).slice(lines.at(-1).indexOf('{')))
      )
    })

  await until('the request to be served', async () => (await send())?.ok)
  const first = await nextSent(0)

  writeFileSync(
    welcome,
    welcomeOriginal.replace('<Heading>Welcome,', `<Heading>${edit}:`)
  )
  await until('the watch build to write the edit', () =>
    readFileSync(join(emails, 'dist/index.js'), 'utf8').includes(edit)
  )
  await send()
  const second = await nextSent(1)
  writeFileSync(welcome, welcomeOriginal)
  stop()
  await new Promise((done) => setTimeout(done, 500))
  restoreDev()
  return { first, second }
}

const withReload = await devSends({ reload: true })
const sent = withReload.first
if (
  sent.template ||
  sent.subject !== expected.subject ||
  sent.htmlLength !== expected.html.length ||
  sent.textLength !== expected.text.length
) {
  fail('pikku dev did not receive the rendered email', JSON.stringify(sent))
}
pass('under pikku dev the template is rendered before the dev server gets it')
if (withReload.second.htmlLength !== expected.html.length + grew) {
  fail(
    'an edited email was not rendered on the next send without a restart',
    JSON.stringify({ ...withReload, expectedGrowth: grew })
  )
}
pass(
  'an email edited while pikku dev runs, rebuilt by the watch build, is rendered as edited on the next send'
)

// the same run with the reload taken away must not show the edit: the check above is about the reload
const withoutReload = await devSends({ reload: false })
if (withoutReload.second.htmlLength !== withoutReload.first.htmlLength) {
  fail(
    'the edit shows without the reload, so the check above proves nothing',
    JSON.stringify(withoutReload)
  )
}
pass('without the reload the same edit is not seen: the check above fails then')

// the templates that ship emails keep the same setup: bundled into one file that imports only react, with a sample for every email
for (const template of ['online-shop', 'field-service']) {
  const dir = join(repoRoot, 'templates', template, 'packages/emails')
  must(`building the ${template} emails`, 'bun', ['run', 'build'], dir)
  const file = join(dir, 'dist/index.js')
  const imports = [
    ...readFileSync(file, 'utf8').matchAll(
      /(?:^|\n)\s*(?:import|export)\b[^;]*?from\s+["']([^"']+)["']/g
    ),
  ].map((match) => match[1])
  const extra = imports.filter((id) => !/^react(-dom)?(\/|$)/.test(id))
  if (extra.length)
    fail(`${template}'s built emails import ${extra.join(', ')}`)
  const names = [
    ...readFileSync(join(dir, 'src/types.ts'), 'utf8')
      .match(/EmailTemplates = \{([\s\S]*?)\n\}/)[1]
      .matchAll(/^\s*'?([\w-]+)'?:/gm),
  ].map((match) => match[1])
  const { samples } = await import(`${pathToFileURL(file).href}?${template}`)
  const missing = names.filter((name) => !Object.hasOwn(samples ?? {}, name))
  if (!names.length || missing.length) {
    fail(`${template} has no sample for ${missing.join(', ') || 'any email'}`)
  }
  pass(
    `${template}'s emails build into one file with a sample for each: ${names.join(', ')}`
  )
}

const config = JSON.parse(readFileSync(join(here, 'pikku.config.json'), 'utf8'))
const old = join(here, 'pikku.refused.config.json')
write(old, JSON.stringify({ ...config, emailTemplatesDir: 'emails' }))
const rejected = run('node', [PIKKU, 'all', '-c', old])
if (
  rejected.ok ||
  !rejected.output.includes('HTML email templates are not compiled any more')
) {
  fail('a config that sets emailTemplatesDir was not refused', rejected.output)
}
cleanUp()
pass('a config that sets emailTemplatesDir is refused')
