/**
 * A main app declaring how Studio sets up its chat-app messaging, in
 * `definePlugin`'s `messaging`, never in the registration's runtime code.
 *
 *   1. pikku all --strict-meta   → passes, and the screens meta carries every
 *                                  step as written; src/studio.ts imports the
 *                                  typed definePlugin from #pikku/screens,
 *                                  which a main app now gets too, and tsc passes
 *   2. a wireMessaging whose
 *      platform has no entry     → a warning (PKU372), and a failure under
 *                                  --strict-meta
 *   3. a second definePlugin     → PKU371, naming both files
 *   4. a message key missing
 *      from messages/en.json     → PKU358
 *   5. an unknown message key    → fails tsc, in the main app
 *   6. a keys step with no
 *      secret                    → PKU345
 *   7. a keys step naming a
 *      secret nobody declares    → a warning (PKU373), a failure under
 *                                  --strict-meta, and a tsc error, since the
 *                                  typed definePlugin knows the secret names
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, '../..')
const PIKKU = join(repoRoot, 'packages/cli/dist/bin/pikku.js')
const TSC = join(repoRoot, 'node_modules/.bin/tsc')
const studioPath = join(here, 'src/studio.ts')
const secondPath = join(here, 'src/studio-second.ts')
const enPath = join(here, 'messages/en.json')
const metaPath = join(here, '.pikku/screens/pikku-screens-meta.gen.json')

class CheckFailed extends Error {}

const fail = (message: string, output?: string): never => {
  if (output) console.error(output)
  console.error(`✗ ${message}`)
  throw new CheckFailed(message)
}

const run = (command: string, args: string[]) => {
  const result = spawnSync(command, args, {
    cwd: here,
    encoding: 'utf8',
    env: { ...process.env, FORCE_COLOR: '0' },
  })
  return { status: result.status, output: `${result.stdout}${result.stderr}` }
}
const pikkuAll = (...flags: string[]) => run('node', [PIKKU, 'all', ...flags])
const tsc = () => run(TSC, ['--noEmit', '-p', join(here, 'tsconfig.json')])

/** Edits a file for one check and always puts it back. */
const withFile = (
  path: string,
  edit: (text: string) => string,
  check: () => void
) => {
  const original = readFileSync(path, 'utf8')
  const edited = edit(original)
  if (edited === original) fail(`the edit to ${path} changed nothing`)
  writeFileSync(path, edited)
  try {
    check()
  } finally {
    writeFileSync(path, original)
    rmSync(secondPath, { force: true })
  }
}

const expectFailure = (code: string, ...flags: string[]) => {
  const result = pikkuAll(...flags)
  if (result.status === 0)
    fail(`pikku all ${flags.join(' ')} passed, expected ${code}`, result.output)
  if (!result.output.includes(code))
    fail(`expected ${code} in the output`, result.output)
  return result.output
}

try {
  withFile(
    join(here, 'src/messaging.ts'),
    (text) =>
      text
        .replaceAll('wireMessaging', 'wireGateway')
        .replace('#pikku/messaging', '#pikku/gateway'),
    () => {
      const output = expectFailure('wire-messaging')
      if (!output.includes('pikku update --update'))
        fail('missing the command to migrate wireGateway', output)
    }
  )
  console.log('✓ pikku all explains how to migrate wireGateway')

  // 1. The declaration builds, its steps reach the meta, and the main app's
  //    typed definePlugin type-checks it.
  const baseline = pikkuAll('--strict-meta')
  if (baseline.status !== 0)
    fail('pikku all --strict-meta failed on the baseline', baseline.output)
  if (/PKU372/.test(baseline.output))
    fail('the baseline warns that slack has no setup', baseline.output)
  if (!existsSync(metaPath)) fail(`no screens meta at ${metaPath}`)
  const meta = JSON.parse(readFileSync(metaPath, 'utf8'))
  const [slack] = meta.messaging ?? []
  if (
    !slack ||
    slack.platform !== 'slack' ||
    slack.title !== 'slack_messaging__title'
  ) {
    fail(`the meta has no slack messaging: ${JSON.stringify(meta.messaging)}`)
  }
  const kinds = slack.setup.map((step: { kind: string }) => step.kind).join(',')
  if (kinds !== 'keys,address,check') fail(`the steps are ${kinds}`)
  if (slack.setup[0].secret !== 'SLACK_CREDENTIALS')
    fail('the keys step lost its secret')
  if (slack.setup[1].values?.field !== 'Request URL')
    fail('the address step lost its values')
  if (slack.setup[2].expect !== 'verified')
    fail('the check step lost its expect')
  const typed = tsc()
  if (typed.status !== 0) fail('tsc failed on the baseline', typed.output)
  console.log(
    '✓ the messaging setup builds under --strict-meta and reaches the meta'
  )

  // 2. A messaging registration with no setup for its platform.
  withFile(
    studioPath,
    (text) => text.replace('slack: {', 'discord: {'),
    () => {
      const warned = pikkuAll()
      if (warned.status !== 0)
        fail(
          'a messaging registration with no setup must only warn',
          warned.output
        )
      if (
        !warned.output.includes('PKU372') ||
        !warned.output.includes("'slack'")
      ) {
        fail('expected the warning PKU372 naming the platform', warned.output)
      }
      expectFailure('PKU372', '--strict-meta')
    }
  )
  console.log(
    '✓ a messaging registration with no setup warns, and fails under --strict-meta'
  )

  // 3. A second definePlugin in the package.
  writeFileSync(
    secondPath,
    "import { definePlugin } from '#pikku/screens'\nexport default definePlugin({ title: 'chat__title', screens: [] })\n"
  )
  const duplicate = expectFailure('PKU371')
  rmSync(secondPath, { force: true })
  if (
    !duplicate.includes('studio.ts') ||
    !duplicate.includes('studio-second.ts')
  ) {
    fail('PKU371 must name both files', duplicate)
  }
  console.log('✓ a second definePlugin fails the build, naming both files')

  // 4. A message key the catalog lacks.
  withFile(
    enPath,
    (text) => text.replace('"slack_check"', '"slack_unused"'),
    () => {
      expectFailure('PKU358')
    }
  )
  console.log('✓ a messaging setup key missing from en.json fails the build')

  // 5. The main app's typed definePlugin refuses an unknown key.
  const regenerated = pikkuAll('--strict-meta')
  if (regenerated.status !== 0)
    fail('pikku all failed after the catalog was put back', regenerated.output)
  withFile(
    studioPath,
    (text) => text.replace("text: 'slack_check'", "text: 'slack_nope'"),
    () => {
      const result = tsc()
      if (result.status === 0 || !result.output.includes('slack_nope')) {
        fail('tsc accepted a message key that is not in en.json', result.output)
      }
    }
  )
  console.log('✓ an unknown message key fails tsc in the main app')

  // 6. A step missing what its kind needs.
  withFile(
    studioPath,
    (text) => text.replace("secret: 'SLACK_CREDENTIALS', ", ''),
    () => {
      expectFailure('PKU345')
    }
  )
  console.log('✓ a keys step with no secret fails the build')

  // 7. A keys step naming a secret no defineSecret declares.
  withFile(
    studioPath,
    (text) =>
      text.replace("secret: 'SLACK_CREDENTIALS'", "secret: 'SLACK_CREDS'"),
    () => {
      const warned = pikkuAll()
      if (warned.status !== 0)
        fail('an undeclared secret must only warn', warned.output)
      if (
        !warned.output.includes('PKU373') ||
        !warned.output.includes("'SLACK_CREDS'")
      ) {
        fail('expected the warning PKU373 naming the secret', warned.output)
      }
      expectFailure('PKU373', '--strict-meta')
      pikkuAll()
      const typed = tsc()
      if (typed.status === 0 || !typed.output.includes('SLACK_CREDS')) {
        fail(
          'tsc accepted a secret that no defineSecret declares',
          typed.output
        )
      }
    }
  )
  console.log('✓ a keys step naming an undeclared secret warns and fails tsc')

  // Leave the generated tree as the baseline's.
  const restored = pikkuAll('--strict-meta')
  if (restored.status !== 0)
    fail(
      'pikku all failed after the checks restored the files',
      restored.output
    )
  console.log('\nAll messaging setup checks passed')
} catch (error) {
  if (!(error instanceof CheckFailed)) console.error(error)
  process.exit(1)
}
