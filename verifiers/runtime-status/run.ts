/**
 * A real app wiring a disabled trigger, listener sources (one with a named
 * function, one inline), a listener that fails to start, one whose teardown
 * throws, and both webhook and listener transports.
 *
 *   1. pikku all                 → writes trigger/pikku-trigger-declarations-meta-
 *                                  verbose.gen.json naming the disabled trigger
 *                                  and every listener source (the inline one
 *                                  included), while the runtime trigger meta
 *                                  still leaves the disabled trigger and the
 *                                  inline source out
 *   2. LocalMetaService          → reads the declarations back
 *   3. boot, fire, stop          → the store holds each listener's state,
 *                                  start, last firing and error, and each
 *                                  a registration's verification, last message and
 *                                  refusal
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { LocalMetaService } from '@pikku/core/services/local-meta'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, '../..')
const PIKKU = join(repoRoot, 'packages/cli/dist/bin/pikku.js')
const pikkuDir = join(here, '.pikku')

const fail = (message: string, output?: string): never => {
  if (output) console.error(output)
  console.error(`✗ ${message}`)
  process.exit(1)
}

const run = (command: string, args: string[]) => {
  const result = spawnSync(command, args, {
    cwd: here,
    encoding: 'utf8',
    env: { ...process.env, FORCE_COLOR: '0', PIKKU_INSPECTOR: 'go' },
  })
  return { status: result.status, output: `${result.stdout}${result.stderr}` }
}
const readJson = (path: string) => JSON.parse(readFileSync(path, 'utf8'))
const same = (actual: unknown, expected: unknown, label: string) => {
  if (JSON.stringify(actual) !== JSON.stringify(expected))
    fail(
      `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`
    )
}

// 1. Generation.
const generated = run('node', [PIKKU, 'all'])
if (generated.status !== 0) fail('pikku all failed', generated.output)

const declarationsPath = join(
  pikkuDir,
  'trigger/pikku-trigger-declarations-meta-verbose.gen.json'
)
if (!existsSync(declarationsPath))
  fail(`no trigger declarations at ${declarationsPath}`, generated.output)
same(
  readJson(declarationsPath),
  {
    disabledTriggers: ['paused'],
    listenerSources: ['broken', 'fragile', 'inline-ticker', 'paused', 'ticker'],
  },
  'the declarations'
)

const wirings = readJson(
  join(pikkuDir, 'trigger/pikku-trigger-wirings-meta-verbose.gen.json')
)
if ('paused' in wirings)
  fail('the runtime trigger meta must keep leaving the disabled trigger out')
const sources = readJson(
  join(pikkuDir, 'trigger/pikku-trigger-sources-meta.gen.json')
)
if ('inline-ticker' in sources)
  fail('the runtime source meta must keep leaving the inline source out')
if (
  existsSync(join(pikkuDir, 'trigger/pikku-trigger-declarations-meta.gen.json'))
)
  fail('the declarations are verbose-only; no minimal copy may ship')

// 2. The meta service.
const declarations = await new LocalMetaService(
  pikkuDir
).getTriggerDeclarationsMeta()
same(declarations.disabledTriggers, ['paused'], 'MetaService disabledTriggers')
same(
  declarations.listenerSources,
  ['broken', 'fragile', 'inline-ticker', 'paused', 'ticker'],
  'MetaService listenerSources'
)

// 3. The running app.
const runtime = run('bun', [join(here, 'src/runtime.ts')])
if (runtime.status !== 0) fail('the runtime check failed', runtime.output)
const reportLine = runtime.output
  .split('\n')
  .find((line) => line.startsWith('REPORT '))
if (!reportLine) fail('the runtime check printed no report', runtime.output)
const report = JSON.parse(reportLine!.slice('REPORT '.length))

same(
  report.http,
  { signed: 200, unsigned: 401, forged: 401, challenge: 200, probe: 401 },
  'the messaging HTTP statuses'
)

const listener = (name: string) =>
  report.listeners.find((l: { name: string }) => l.name === name)

const ticker = listener('ticker')
if (ticker?.state !== 'stopped' || !ticker.startedAt || !ticker.lastFiredAt)
  fail(`ticker: ${JSON.stringify(ticker)}`)
if (listener('inline-ticker'))
  fail('an inline source has no meta and never runs, so it has no status')
const broken = listener('broken')
if (broken?.state !== 'failed' || broken.error?.message !== 'cannot connect')
  fail(`broken: ${JSON.stringify(broken)}`)
if (broken.startedAt !== null) fail('a source that never started has startedAt')
const fragile = listener('fragile')
if (
  fragile?.state !== 'failed' ||
  fragile.error?.message !== 'teardown refused'
)
  fail(`fragile: ${JSON.stringify(fragile)}`)
if (listener('paused')) fail('a disabled trigger must not start a listener')

const messaging = (name: string) =>
  report.messaging.find((g: { name: string }) => g.name === name)
const slack = messaging('slack')
if (!slack?.verifiedAt || !slack.lastMessageAt)
  fail(`slack: ${JSON.stringify(slack)}`)
// Refused inside the adapter's verifyWebhook, not by middleware; the probe
// (reason 'missing signature') must not have replaced the last real refusal.
if (slack.rejected?.reason !== 'bad signature')
  fail(`slack refusal: ${JSON.stringify(slack.rejected)}`)
if (!messaging('telegram')?.lastMessageAt)
  fail(`telegram: ${JSON.stringify(messaging('telegram'))}`)

console.log('✓ runtime-status')
