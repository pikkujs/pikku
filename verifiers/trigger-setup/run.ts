/**
 * A main app wording its triggers on `wireTrigger` (`title`, `description`)
 * and describing in `definePlugin` how a person connects its webhook source
 * (`triggerSources`), and the schemas a webhook source's events carry.
 *
 *   1. pikku all --strict-meta   → passes; the trigger meta carries the title
 *                                  and description of every wireTrigger, the
 *                                  screens meta every step as written (the new
 *                                  `manual` kind included) and no `triggers`; the webhook
 *                                  source's meta names a schema per event and
 *                                  each is generated; a listener source's
 *                                  `output` schema reaches its function's meta;
 *                                  tsc passes with the typed #pikku/screens
 *   2. a wireTrigger no source
 *      fires                     → PKU374 (a warning; a failure under --strict-meta)
 *   3. a source with no trigger  → PKU375, a warning that --strict-meta leaves be
 *   4. a disabled trigger        → draws nothing, and keeps its source used
 *   5. a trigger with no
 *      description              → PKU376 (a warning; a failure under --strict-meta);
 *                                  a title alone does not satisfy it
 *   6. a webhook source with no
 *      triggerSources entry      → PKU377 (a warning; a failure under --strict-meta)
 *   7. a keys step naming a
 *      secret that is neither
 *      declared nor the source's
 *      credential                → PKU378, and a tsc error; a declared
 *                                  defineSecret passes both
 *   8. a message key missing     → PKU358; an unknown one fails tsc
 *   9. an empty setup, a link
 *      step, a step with no
 *      secret                    → PKU345
 *  10. a source keyed by a name
 *      nothing wires, and a
 *      `triggers` field          → fails tsc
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
const tickerPath = join(here, 'src/ticker.ts')
const extraPath = join(here, 'src/extra.ts')
const triggerMetaPath = join(
  here,
  '.pikku/trigger/pikku-trigger-wirings-meta-verbose.gen.json'
)
const enPath = join(here, 'messages/en.json')
const pikkuDir = join(here, '.pikku')
const metaPath = join(pikkuDir, 'screens/pikku-screens-meta.gen.json')
const webhookMetaPath = join(
  pikkuDir,
  'webhooks/pikku-webhook-sources-meta.gen.json'
)
const functionsMetaPath = join(
  pikkuDir,
  'function/pikku-functions-meta.gen.json'
)
const schemaPath = (name: string) =>
  join(pikkuDir, 'schemas/schemas', `${name}.schema.json`)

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
const readJson = (path: string) => JSON.parse(readFileSync(path, 'utf8'))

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
    rmSync(extraPath, { force: true })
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

/** A warning without --strict-meta, naming `needle`, and a failure with it. */
const expectWarnThenFail = (code: string, needle: string) => {
  const warned = pikkuAll()
  if (warned.status !== 0)
    fail(`${code} must only warn without --strict-meta`, warned.output)
  if (!warned.output.includes(code) || !warned.output.includes(needle))
    fail(`expected the warning ${code} naming ${needle}`, warned.output)
  expectFailure(code, '--strict-meta')
}

const restore = () => {
  const result = pikkuAll('--strict-meta')
  if (result.status !== 0)
    fail('pikku all --strict-meta failed on the restored files', result.output)
}

try {
  // 1. The declarations build, reach the meta, and the typed definePlugin
  //    type-checks them.
  const baseline = pikkuAll('--strict-meta')
  if (baseline.status !== 0)
    fail('pikku all --strict-meta failed on the baseline', baseline.output)
  for (const code of ['PKU374', 'PKU375', 'PKU376', 'PKU377', 'PKU378'])
    if (baseline.output.includes(code))
      fail(`the baseline draws ${code}`, baseline.output)
  if (!existsSync(metaPath)) fail(`no screens meta at ${metaPath}`)
  const meta = readJson(metaPath)
  if (meta.triggers !== undefined)
    fail(`definePlugin has no triggers, yet the meta has ${meta.triggers}`)
  const wirings = readJson(triggerMetaPath)
  const received = wirings['bank:payment.received']
  if (
    received?.title !== 'Payment received' ||
    received?.description !== 'A payment arrives at the bank.'
  )
    fail(`a trigger lost its wording: ${JSON.stringify(received)}`)
  const refunded = wirings['bank:payment.refunded']
  if (refunded?.title !== undefined || !refunded?.description)
    fail(`a title is optional: ${JSON.stringify(refunded)}`)
  if (wirings.ticker?.title !== 'Tick' || !wirings.ticker?.description)
    fail(`the ticker lost its wording: ${JSON.stringify(wirings.ticker)}`)
  const [bank] = meta.triggerSources ?? []
  if (!bank || bank.source !== 'bank' || bank.title !== 'bank_source__title')
    fail(`the meta has no bank source: ${JSON.stringify(meta.triggerSources)}`)
  const kinds = bank.setup.map((step: { kind: string }) => step.kind).join()
  if (kinds !== 'keys,address,manual,check') fail(`the steps are ${kinds}`)
  if (bank.setup[0].secret !== 'bankWebhookSecret')
    fail('the keys step lost its secret')
  if (bank.setup[2].values?.menu !== 'Developers')
    fail('the manual step lost its values')

  const webhooks = readJson(webhookMetaPath)
  const eventSchemas = webhooks.bank?.eventSchemas
  if (
    eventSchemas?.['payment.received'] !== 'BankPaymentReceivedEvent' ||
    eventSchemas?.['payment.refunded'] !== 'BankPaymentRefundedEvent'
  )
    fail(
      `the source meta names no schema per event: ${JSON.stringify(webhooks)}`
    )
  const receivedSchema = schemaPath('BankPaymentReceivedEvent')
  if (!existsSync(receivedSchema))
    fail(`no schema was generated at ${receivedSchema}`)
  if (!('amount' in readJson(receivedSchema).properties))
    fail('the event schema does not describe what the event carries')

  const ticker = readJson(functionsMetaPath).tickSource
  if (ticker?.outputs?.[0] !== 'TickSourceOutput')
    fail(
      `a listener source's output schema is not in its function meta: ${JSON.stringify(ticker)}`
    )
  if (!existsSync(schemaPath('TickSourceOutput')))
    fail("a listener source's output schema was not generated")
  const typed = tsc()
  if (typed.status !== 0) fail('tsc failed on the baseline', typed.output)
  console.log(
    '✓ trigger wording and the webhook source reach the meta, with a schema per event and the listener output, under --strict-meta'
  )

  // 2. A trigger no source fires.
  writeFileSync(
    extraPath,
    "import { wireTrigger } from '#pikku/trigger/pikku-trigger-types.gen.js'\nimport { pikkuSessionlessFunc } from '#pikku/function'\nwireTrigger({ name: 'ghost:event', description: 'Never fires.', func: pikkuSessionlessFunc<void, void>({ func: async () => {} }) })\n"
  )
  expectWarnThenFail('PKU374', "'ghost:event'")
  rmSync(extraPath, { force: true })
  console.log(
    '✓ a trigger no source fires warns, and fails under --strict-meta'
  )

  // 3. A source with no trigger is a plain warning.
  writeFileSync(
    extraPath,
    "import { pikkuTriggerFunc, wireTriggerSource } from '#pikku/trigger'\nexport const idleSource = pikkuTriggerFunc<void, void>(async () => () => {})\nwireTriggerSource({ name: 'idle', func: idleSource })\n"
  )
  const idle = pikkuAll('--strict-meta')
  if (idle.status !== 0)
    fail('a source with no trigger must never fail --strict-meta', idle.output)
  if (!idle.output.includes('PKU375') || !idle.output.includes("'idle'"))
    fail('expected the warning PKU375 naming the source', idle.output)
  rmSync(extraPath, { force: true })
  console.log(
    '✓ a source with no trigger warns, and --strict-meta leaves it be'
  )

  // 4. A disabled trigger is not wired: it is not reported, and the source it
  //    belonged to is not reported unused.
  withFile(
    tickerPath,
    (text) =>
      text.replace(
        "  description: 'Fires every second.',\n",
        "  description: 'Fires every second.',\n  disabled: true,\n"
      ),
    () => {
      const result = pikkuAll('--strict-meta')
      if (result.status !== 0)
        fail('a disabled trigger must not fail --strict-meta', result.output)
      for (const code of ['PKU375', 'PKU376'])
        if (result.output.includes(code))
          fail(`a disabled trigger drew ${code}`, result.output)
    }
  )
  console.log('✓ a disabled trigger draws nothing and keeps its source used')

  // 5. A trigger with no description; a title does not stand in for it.
  withFile(
    tickerPath,
    (text) => text.replace("  description: 'Fires every second.',\n", ''),
    () => {
      expectWarnThenFail('PKU376', "Trigger 'ticker' is wired with no")
    }
  )
  console.log(
    '✓ a trigger with no description warns, and fails under --strict-meta'
  )

  // 6. A webhook source with no entry.
  withFile(
    studioPath,
    (text) => text.replace('    bank: {', '    bunk: {'),
    () => {
      expectWarnThenFail('PKU377', "triggerSources['bank']")
    }
  )
  console.log(
    '✓ a webhook source with no entry warns, and fails under --strict-meta'
  )

  // 7. A keys step naming a secret that is not the source's credential.
  withFile(
    studioPath,
    (text) => text.replace("secret: 'bankWebhookSecret'", "secret: 'BANK_KEY'"),
    () => {
      expectWarnThenFail('PKU378', "'BANK_KEY'")
      pikkuAll()
      const result = tsc()
      if (result.status === 0 || !result.output.includes('BANK_KEY'))
        fail(
          'tsc accepted a secret that is not a source credential',
          result.output
        )
    }
  )
  restore()
  console.log(
    '✓ a keys step naming an undeclared secret warns, fails --strict-meta and tsc'
  )

  // 7b. The same step naming a defineSecret of the app (a provider API key).
  writeFileSync(
    extraPath,
    "import { z } from 'zod'\nimport { defineSecret } from '#pikku/secrets/pikku-secret-types.gen.js'\nexport const BankApiKeySchema = z.string()\ndefineSecret({ name: 'bankApiKey', displayName: 'Bank API key', secretId: 'BANK_API_KEY', schema: BankApiKeySchema })\n"
  )
  withFile(
    studioPath,
    (text) =>
      text.replace("secret: 'bankWebhookSecret'", "secret: 'BANK_API_KEY'"),
    () => {
      const result = pikkuAll('--strict-meta')
      if (result.status !== 0 || result.output.includes('PKU378'))
        fail('a declared secret must pass a keys step', result.output)
      const typed = tsc()
      if (typed.status !== 0)
        fail('tsc refused a declared secret in a keys step', typed.output)
    }
  )
  restore()
  console.log('✓ a keys step may name a defineSecret of the app')

  // 8. Message keys.
  withFile(
    enPath,
    (text) => text.replace('"bank_check"', '"bank_unused"'),
    () => {
      expectFailure('PKU358')
    }
  )
  restore()
  withFile(
    studioPath,
    (text) => text.replace("text: 'bank_check'", "text: 'bank_nope'"),
    () => {
      const result = tsc()
      if (result.status === 0 || !result.output.includes('bank_nope'))
        fail('tsc accepted a message key that is not in en.json', result.output)
    }
  )
  console.log(
    '✓ a missing message key fails the build, an unknown one fails tsc'
  )

  // 9. A step or a setup the shape refuses.
  withFile(
    studioPath,
    (text) => text.replace(/setup: \[[\s\S]*?\n {6}\],/, 'setup: [],'),
    () => {
      expectFailure('PKU345')
    }
  )
  withFile(
    studioPath,
    (text) => text.replace("kind: 'manual'", "kind: 'link'"),
    () => {
      expectFailure('PKU345')
    }
  )
  withFile(
    studioPath,
    (text) => text.replace("secret: 'bankWebhookSecret', ", ''),
    () => {
      expectFailure('PKU345')
    }
  )
  console.log(
    '✓ an empty setup, a link step and a keys step with no secret fail the build'
  )

  // 10. Keys nothing wires fail tsc in the main app, and a trigger is worded on
  //     its wireTrigger, not in definePlugin.
  restore()
  withFile(
    studioPath,
    (text) => text.replace('    bank: {', '    bnak: {'),
    () => {
      const result = tsc()
      if (result.status === 0 || !result.output.includes('bnak'))
        fail('tsc accepted a source no webhook source names', result.output)
    }
  )
  withFile(
    studioPath,
    (text) =>
      text.replace(
        '  triggerSources: {',
        "  triggers: { ticker: { title: 'bank__title', description: 'bank__title' } },\n  triggerSources: {"
      ),
    () => {
      const result = tsc()
      if (result.status === 0 || !result.output.includes('triggers'))
        fail('tsc accepted a triggers field in definePlugin', result.output)
    }
  )
  console.log(
    '✓ a source nothing wires and a definePlugin `triggers` field fail tsc'
  )

  restore()
  console.log('\nAll trigger setup checks passed')
} catch (error) {
  if (!(error instanceof CheckFailed)) console.error(error)
  process.exit(1)
}
