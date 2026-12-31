/**
 * A project whose emails are React components in a workspace package, built,
 * generated, type-checked and run for real:
 *
 *   1. the emails package builds with @pikku/react-email/vite: classes become inline
 *      styles with the theme's colours, and no className or Tailwind is left
 *   2. a class that cannot be an inline style fails that build, naming the file
 *   3. pikku all and tsc pass on the project, and pikku all leaves the emails
 *      package alone: it is not built, and nothing about it is generated
 *   4. an email that does not exist, or the wrong data, fails tsc
 *   5. under `pikku dev`, a request that sends an email reaches the dev server's
 *      own email service rendered. That service logs and sends nothing. An
 *      edited email is not rebuilt: that is the project's to run
 *   6. a config that still sets emailTemplatesDir is refused
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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

// an email edited and not built stays as it was built: pikku all neither builds the package nor describes it
const builtFile = join(emails, 'dist/index.js')
const beforeAll = readFileSync(builtFile, 'utf8')
try {
  writeFileSync(source, original.replace('Welcome,', 'Not built yet,'))
  must('pikku all with an edited email', 'node', [PIKKU, 'all'])
  if (readFileSync(builtFile, 'utf8') !== beforeAll) {
    fail('pikku all built the emails package')
  }
} finally {
  writeFileSync(source, original)
}
if (existsSync(join(here, '.pikku/email'))) {
  fail('pikku all wrote something about the emails to .pikku/email')
}
pass('pikku all does not build the emails package or generate anything for it')

for (const [what, email] of [
  ['an email that does not exist', "{ name: 'nope', data: {} }"],
  ['the wrong data', "{ name: 'welcome', data: { name: 'Ada' } }"],
]) {
  const file = join(here, 'src/refused.ts')
  write(
    file,
    `import { renderEmail } from '@pikku/verifiers-emails-package'
import type { SingletonServices } from '../types/application-types.d.js'

export const send = async ({ messaging }: SingletonServices) => {
  await messaging.email.send({ to: 'a@example.invalid', ...renderEmail(${email}) })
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

const restoreSource = () => writeFileSync(source, original)
process.on('exit', restoreSource)

/** Sends the welcome email under `pikku dev`, then edits its source and sends it again. */
const devSends = async () => {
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

  // long enough for a watch build to have rewritten dist, had there been one
  writeFileSync(source, original.replace('Welcome,', 'Edited under pikku dev,'))
  await new Promise((done) => setTimeout(done, 5_000))
  const rebuilt = readFileSync(builtFile, 'utf8') !== beforeDev
  restoreSource()
  await send()
  const second = await nextSent(1)
  stop()
  return { first, second, rebuilt }
}

const beforeDev = readFileSync(builtFile, 'utf8')
const { first: sent, second, rebuilt } = await devSends()
if (
  sent.to !== 'ada@example.invalid' ||
  sent.template ||
  sent.subject !== expected.subject ||
  sent.htmlLength !== expected.html.length ||
  sent.textLength !== expected.text.length
) {
  fail('pikku dev did not receive the rendered email', JSON.stringify(sent))
}
pass('under pikku dev the email is rendered before the dev server gets it')
if (rebuilt || second.htmlLength !== sent.htmlLength) {
  fail(
    'pikku dev rebuilt an edited email',
    JSON.stringify({ sent, second, rebuilt })
  )
}
pass('pikku dev does not build or watch the emails package')

const config = JSON.parse(readFileSync(join(here, 'pikku.config.json'), 'utf8'))
const old = join(here, 'pikku.refused.config.json')
write(old, JSON.stringify({ ...config, emailTemplatesDir: 'emails' }))
const rejected = run('node', [PIKKU, 'all', '-c', old])
if (rejected.ok || !rejected.output.includes('Pikku has no email templates')) {
  fail('a config that sets emailTemplatesDir was not refused', rejected.output)
}
cleanUp()
pass('a config that sets emailTemplatesDir is refused')
