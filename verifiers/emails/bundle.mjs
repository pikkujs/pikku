/**
 * What Pikku's deploy bundles carry of react-email, built for real and read:
 *
 *   - `pikku deploy plan --provider standalone` (the node bundle) and
 *     `--provider cloudflare` (the worker bundle) run on this project, offline:
 *     nothing is deployed and no credentials are involved
 *   - neither bundle may hold react-email's tooling (tailwindcss, socket.io,
 *     esbuild, chokidar, prismjs, marked, css-tree, prettier, react-email's own
 *     package, @react-email/*), and the emails package's own build stays small
 *   - the worker bundle never mentions `node:fs`: the dev reload lives in
 *     @pikku/react-email/dev, which `pikku dev` supplies and no bundle reaches
 *   - the check can fail: the same project with Tailwind made reachable
 *     through @pikku/react-email is refused, and so is every marker it looks for
 *
 * The bundles are minified, so a package that was bundled in leaves no name
 * behind. What is matched is therefore three things, none a bare word:
 *   1. a string that is the package or a path inside it (`"tailwindcss"`,
 *      `'prettier/standalone'`): an import, a require, a dynamic import, or a
 *      CSS `@import`. The element marker `Symbol.for("react-email.element")` of
 *      the components that ARE bundled is not that string, and is not matched
 *   2. a path through node_modules to the package, which bundlers leave in
 *      comments and error text
 *   3. text only that package's code has once it is inlined (tailwind's
 *      `--tw-` variables and its parser's token names, prism's `Prism`),
 *      taken from what a bundle with Tailwind reachable adds
 * and the emails package's `dist/index.js` has a size budget, because that is
 * where react-email's components land and it grows by 800 KB when Tailwind
 * is reachable.
 */
import { spawnSync } from 'node:child_process'
import {
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, '../..')
const emails = join(here, 'packages/emails')
const reactEmail = join(repoRoot, 'packages/react-email')
const PIKKU = join(repoRoot, 'packages/cli/dist/bin/pikku.js')

const BANNED = [
  'tailwindcss',
  'socket.io',
  'esbuild',
  'chokidar',
  'prismjs',
  'marked',
  'css-tree',
  'prettier',
  'react-email',
  '@react-email',
  // the build-only package itself: none of it runs where the emails do
  '@pikku/react-email',
]
const FINGERPRINTS = [
  ['tailwindcss', '--tw-'],
  ['tailwindcss', 'AtTheme'],
  ['tailwindcss', 'ThemeFunction'],
  ['prismjs', 'Prism'],
  // what the dev entry of @pikku/react-email does: it re-imports the built file with its mtime and size in the URL
  ['@pikku/react-email/dev', '?v='],
]
const EMAILS_DIST_BUDGET = 400_000

const escape = (name) => name.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&')

/** What a bundle's text says about the packages that must not be in it. */
export const findings = (text, { worker = false } = {}) => {
  const found = []
  for (const name of BANNED) {
    const specifier = new RegExp(`["'\`]${escape(name)}(?:/[^"'\`\\s]*)?["'\`]`)
    const path = new RegExp(
      `node_modules/(?:\\.bun/[^/]+/node_modules/)?${escape(name)}/`
    )
    if (specifier.test(text)) found.push(`${name}: imported or required`)
    if (path.test(text)) found.push(`${name}: a path through node_modules`)
  }
  for (const [name, fingerprint] of FINGERPRINTS) {
    if (text.includes(fingerprint)) {
      found.push(`${name}: its code is inlined (${fingerprint})`)
    }
  }
  if (worker) {
    if (text.includes('node:fs')) {
      found.push(
        'node:fs: the worker bundle mentions it, so file reading is reachable'
      )
    }
    if (
      /(?:from\s*|import\s*\(\s*|require\(\s*)["']node:fs(?:\/promises)?["']/.test(
        text
      )
    ) {
      found.push('node:fs: a static import in a worker bundle')
    }
  }
  return found
}

const run = (command, args, cwd = here) => {
  const result = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  return { ok: result.status === 0, output: result.stdout + result.stderr }
}

const restores = []
const restore = () => {
  for (const [file, content] of restores.splice(0).reverse()) {
    writeFileSync(file, content)
  }
}
process.on('exit', restore)
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    restore()
    process.exit(1)
  })
}
const edit = (file, change) => {
  const original = readFileSync(file, 'utf8')
  restores.push([file, original])
  writeFileSync(file, change(original))
}

const fail = (message, output = '') => {
  restore()
  console.error(output)
  console.error(`✗ ${message}`)
  process.exit(1)
}
const pass = (message) => console.log(`✓ ${message}`)
const must = (message, command, args, cwd) => {
  const result = run(command, args, cwd)
  if (!result.ok) fail(`${message} failed`, result.output)
  return result.output
}

const kb = (bytes) => `${(bytes / 1024).toFixed(0)} KB`

const bundlesOf = () => {
  const standalone = join(here, '.deploy/standalone')
  const cloudflare = join(here, '.deploy/cloudflare/units')
  const units = (dir, provider) =>
    existsSync(dir)
      ? readdirSync(dir)
          .map((unit) => join(dir, unit, 'bundle.js'))
          .filter(existsSync)
          .map((file) => ({ provider, file }))
      : []
  return [
    ...units(standalone, 'standalone'),
    ...units(cloudflare, 'cloudflare'),
  ]
}

/** Builds the emails package and both deploy bundles from what is on disk now. */
const bundle = () => {
  rmSync(join(here, '.deploy'), { recursive: true, force: true })
  must('building the emails package', 'bun', ['run', 'build'], emails)
  must('pikku all', 'node', [PIKKU, 'all'])
  for (const provider of ['standalone', 'cloudflare']) {
    must(`deploy plan (${provider})`, 'node', [
      PIKKU,
      'deploy',
      'plan',
      '--provider',
      provider,
      '--result-file',
      `.deploy/${provider}/plan-result.json`,
    ])
  }
  const bundles = bundlesOf()
  if (bundles.length !== 2) {
    fail(`expected a node and a worker bundle, found ${bundles.length}`)
  }
  return bundles.map(({ provider, file }) => ({
    provider,
    file,
    size: statSync(file).size,
    text: readFileSync(file, 'utf8'),
  }))
}
const problemsOf = (bundles) => [
  ...bundles.flatMap(({ provider, text }) =>
    findings(text, { worker: provider === 'cloudflare' }).map(
      (problem) => `${provider} bundle: ${problem}`
    )
  ),
  ...(statSync(join(emails, 'dist/index.js')).size > EMAILS_DIST_BUDGET
    ? [
        `the emails package's dist/index.js is ${kb(statSync(join(emails, 'dist/index.js')).size)}, over ${kb(EMAILS_DIST_BUDGET)}`,
      ]
    : []),
]

// the markers do what they say: each of these must be found, and what must stay must not be
for (const [text, expected] of [
  ['import x from"tailwindcss";', 'tailwindcss: imported or required'],
  ["import('prettier/standalone')", 'prettier: imported or required'],
  ['require("chokidar")', 'chokidar: imported or required'],
  ['@import "tailwindcss";', 'tailwindcss: imported or required'],
  [
    '// node_modules/.bun/marked@15.0.12/node_modules/marked/lib/marked.esm.js',
    'marked: a path through node_modules',
  ],
  ['from "@react-email/render"', '@react-email: imported or required'],
  ['x=Symbol.for("react-email.element")', undefined],
  ['"is marked destructive"; "react-email components"', undefined],
]) {
  const found = findings(text)
  if (expected ? !found.includes(expected) : found.length) {
    fail(
      `the matcher does not hold for ${JSON.stringify(text)}`,
      found.join('\n')
    )
  }
}
if (!findings('import x from "node:fs"', { worker: true }).length) {
  fail('the matcher does not see a static node:fs import in a worker bundle')
}
if (!findings('let fs="node:fs";await import(fs)', { worker: true }).length) {
  fail('the matcher lets a worker bundle mention node:fs through a variable')
}
if (findings('let fs="node:fs";await import(fs)').length) {
  fail('the matcher refuses node:fs in a node bundle, which uses it')
}
if (!findings('x=`${a}?v=${b}`').length) {
  fail('the matcher does not see the dev reload')
}
pass(
  'the matcher finds the imports, requires and node_modules paths it is for, and not the words around them'
)

const good = bundle()
const problems = problemsOf(good)
if (problems.length) {
  fail('a deploy bundle carries react-email tooling', problems.join('\n'))
}
for (const { provider, file, size, text } of good) {
  const external = [
    ...new Set(
      [
        ...text.matchAll(
          /(?:from\s*|require\(\s*|import\(\s*)["']([^"'./][^"']*)["']/g
        ),
      ].map((match) => match[1])
    ),
  ].filter(
    (name) =>
      /^(@[\w.-]+\/)?[\w.-]+(\/[\w./-]+)?$/.test(name) &&
      !name.startsWith('node:')
  )
  console.log(
    `  ${provider}: ${file.slice(here.length + 1)} ${kb(size)}; stays external: ${external.join(', ') || 'nothing'}`
  )
}
console.log(
  `  emails package dist/index.js ${kb(statSync(join(emails, 'dist/index.js')).size)}`
)
pass(
  'neither the node bundle nor the worker bundle carries react-email tooling or the dev reload, and the worker never mentions node:fs'
)

// the same project, with Tailwind made reachable through @pikku/react-email
edit(
  join(reactEmail, 'src/index.ts'),
  (source) =>
    `${source}\nexport { Tailwind, pixelBasedPreset, render } from 'react-email'\n`
)
must('building @pikku/react-email', 'bun', ['run', 'build'], reactEmail)
edit(
  join(emails, 'src/index.ts'),
  (source) =>
    `import { Tailwind, pixelBasedPreset, render } from '@pikku/react-email'\n${source}\nexport const reachable = () =>\n  render(createElement(Tailwind, { config: { presets: [pixelBasedPreset] } } as never, createElement('div', { className: 'p-4' })))\n`
)
const bad = bundle()
const badProblems = problemsOf(bad)
restore()
must('rebuilding @pikku/react-email', 'bun', ['run', 'build'], reactEmail)
must('rebuilding the emails package', 'bun', ['run', 'build'], emails)
if (!badProblems.some((problem) => problem.includes('tailwindcss'))) {
  fail(
    'Tailwind reachable in the emails was not found in the bundles',
    badProblems.join('\n')
  )
}
if (!badProblems.some((problem) => problem.includes('dist/index.js is'))) {
  fail('the size budget did not notice Tailwind in the emails package')
}
for (const { provider, size } of bad) {
  console.log(`  with Tailwind reachable, ${provider}: ${kb(size)}`)
}
pass(
  `with Tailwind reachable the same check fails: ${badProblems.length} findings`
)
