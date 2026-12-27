/**
 * An addon declaring its Studio screens with definePlugin.
 *
 *   1. pikku all             → passes, and the screens meta carries every
 *                              field as written (scope, nav, badge, needsApp,
 *                              layout, replaces, scopes)
 *   2. messages/de.json      → lacks a title key: a warning, not a failure
 *   3. a non-literal field   → PKU345, the inspector reads screens statically
 *   4. a path used twice     → PKU357
 *   5. a title key missing
 *      from messages/en.json → PKU358
 *   6. a badge naming no
 *      function of the addon → PKU359
 *   7. a screen agent        → recorded with its frontmatter keys, and
 *                              defaultChat: false is carried into the meta
 *   8. an invalid agent      → PKU365, and only PKU365
 *   9. package.json "files"  → PKU366 when it leaves out agents/ (for a valid
 *                              agent) or skills/ (when skills/<x>/SKILL.md
 *                              exists); passes when it covers them, or when
 *                              there is no "files" at all
 *  10. pikku new addon --ui  → package.json carries the studio block and
 *                              ships agents and skills
 *  11. widgets, things and
 *      arranged screens      → reach the meta as written, project RPC
 *                              sources and destructive actions included
 *  12. #pikku/addon/screens  → definePlugin typed against the addon's
 *                              functions and message keys: the fixture passes
 *                              tsc, and a slot `from` naming no key of its
 *                              source's output, or an unknown message key,
 *                              fails tsc
 *  13. a slot copy key
 *      missing from en.json  → PKU358
 *  14. a destructive action
 *      without confirm, or a
 *      malformed RPC name    → PKU345
 *  15. copy shared through a
 *      const and spread, nested
 *      texts, `$` and a head's
 *      figures; a go:/<path>
 *      action                → reach the meta as written; a figure the
 *                              source returns with no wording fails tsc
 *  16. a nested copy key or a
 *      widget description key
 *      missing from en.json  → PKU358
 *  17. a go: action without a
 *      leading slash         → PKU345
 *  18. *.attention.ts        → pikkuAttentionFunc is discovered: the meta
 *                              carries widget, every and the schedule;
 *                              #pikku/attention is typed with the project's
 *                              services, and loading the bootstrap registers
 *                              the func and schedules nothing (that is
 *                              scaffold.attention's one timer)
 *                              for each watched project
 *  18b. wiring the workflow
 *      queues before singleton
 *      services exist        → neither throws nor warns that per-workflow
 *                              queues are missing, and the attention func
 *                              has no workflow meta
 *  19. an attention widget on
 *      a screen or slot the
 *      plugin does not arrange → an error naming the plugin, and the build
 *                              fails
 *  20. an every of seconds   → an error, and the build fails
 *  21. two attention funcs
 *      for one widget        → an error naming both, and the build fails
 *  22. pikkuAttentionFunc in a
 *      file not named
 *      *.attention.ts        → an error, and the build fails
 */
import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, '../..')
const PIKKU = join(repoRoot, 'packages/cli/dist/bin/pikku.js')
const TSC = join(repoRoot, 'node_modules/.bin/tsc')
const screensPath = join(here, 'src', 'screens.ts')
const enPath = join(here, 'messages', 'en.json')
const packagePath = join(here, 'package.json')

class CheckFailed extends Error {}

/** Throws rather than exits, so withFile puts an edited fixture back first. */
const fail = (message, output) => {
  if (output) console.error(output)
  console.error(`✗ ${message}`)
  throw new CheckFailed(message)
}

process.on('uncaughtException', (error) => {
  if (!(error instanceof CheckFailed)) console.error(error)
  process.exit(1)
})

const pikkuAll = () => {
  const result = spawnSync('node', [PIKKU, 'all'], {
    cwd: here,
    encoding: 'utf8',
    env: { ...process.env, FORCE_COLOR: '0' },
  })
  return { status: result.status, output: `${result.stdout}${result.stderr}` }
}

const withFile = (path, edit, check) => {
  const original = readFileSync(path, 'utf8')
  try {
    const edited = edit(original)
    if (edited === original) fail(`the edit to ${path} changed nothing`)
    writeFileSync(path, edited)
    check()
  } finally {
    writeFileSync(path, original)
  }
}

const expectFailure = (code, message) => {
  const result = pikkuAll()
  if (result.status === 0 || !result.output.includes(code)) {
    fail(message, result.output)
  }
}

const ok = pikkuAll()
if (ok.status !== 0) fail('pikku all failed on a valid definePlugin', ok.output)

const metaPath = join(
  here,
  '.pikku',
  'addon',
  'screens',
  'pikku-screens-meta.gen.json'
)
if (!existsSync(metaPath))
  fail(`pikku all wrote no screens meta at ${metaPath}`)
const meta = JSON.parse(readFileSync(metaPath, 'utf8'))
const expected = {
  title: 'studio_verifier__title',
  screens: [
    {
      path: '/studio-verifier',
      title: 'studio_verifier_inbox__title',
      scope: 'project',
      nav: { area: 'project', icon: 'inbox', order: 10, badge: 'pendingCount' },
      needsApp: true,
      scopes: ['studio-verifier:read'],
      agent: 'helper',
      defaultChat: false,
      agentTitle: 'studio_verifier_agent__title',
      agentDescription: 'studio_verifier_agent__description',
      component: './screens/Inbox.js',
    },
    {
      path: '/studio-verifier/settings',
      title: 'studio_verifier_settings__title',
      scope: 'team',
      nav: { area: 'team', icon: 'settings', order: 20 },
      layout: 'bare',
      replaces: true,
      component: './screens/Settings.js',
    },
    {
      path: '/studio-verifier/console',
      title: 'studio_verifier_console__title',
      scope: 'studio',
      app: 'console',
    },
  ],
}
const sortKeys = (value) =>
  Array.isArray(value)
    ? value.map(sortKeys)
    : value && typeof value === 'object'
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, sortKeys(value[key])])
        )
      : value
const strip = (manifest) =>
  sortKeys({
    title: manifest.title,
    screens: manifest.screens.map(({ sourceFile, ...screen }) => screen),
  })
if (JSON.stringify(strip(meta)) !== JSON.stringify(sortKeys(expected))) {
  fail(
    'the screens meta does not carry the screens as written',
    JSON.stringify(meta, null, 2)
  )
}
console.log('✓ pikku all passes and the screens meta carries every field')

if (
  !ok.output.includes('studio_verifier_console__title') ||
  !ok.output.includes('de.json')
) {
  fail('no warning for the title key messages/de.json lacks', ok.output)
}
console.log('✓ a key missing from another locale is a warning')

withFile(
  screensPath,
  (text) => text.replace("icon: 'inbox',", "icon: ['in', 'box'].join(''),"),
  () => expectFailure('PKU345', 'a non-literal nav icon built')
)
console.log('✓ a non-literal field fails with PKU345')

withFile(
  screensPath,
  (text) =>
    text.replace(
      "path: '/studio-verifier/console',",
      "path: '/studio-verifier',"
    ),
  () => expectFailure('PKU357', 'a path used twice built')
)
console.log('✓ a duplicate path fails with PKU357')

withFile(
  enPath,
  (text) =>
    text.replace('  "studio_verifier_settings__title": "Settings",\n', ''),
  () => expectFailure('PKU358', 'a title key missing from en.json built')
)
console.log('✓ a title key missing from messages/en.json fails with PKU358')

withFile(
  screensPath,
  (text) => text.replace("badge: 'pendingCount'", "badge: 'unreadCount'"),
  () => expectFailure('PKU359', 'a badge naming no function built')
)
console.log('✓ a badge naming no function fails with PKU359')

const health = meta.arrangedScreens?.find((screen) => screen.id === 'health')
if (
  health?.path !== '/studio-verifier/health-next' ||
  health.source !== 'healthScreen' ||
  JSON.stringify(health.poll) !== JSON.stringify({ fast: 3000, slow: 45000 }) ||
  JSON.stringify(health.shows) !== JSON.stringify(['meta']) ||
  health.slots?.[0]?.copy?.wrong?.headline !==
    'studio_verifier_verdict_wrong__headline' ||
  health.slots?.[1]?.own !== true
) {
  fail(
    'the arranged screen is not in the meta as written',
    JSON.stringify(meta.arrangedScreens, null, 2)
  )
}
const thing = meta.things?.find((entry) => entry.kind === 'meta')
const forget = thing?.actions?.find((action) => action.id === 'forget')
if (
  thing?.source !== 'console:getAllMeta' ||
  forget?.run !== 'admin:flagPrune' ||
  forget.destructive !== true ||
  forget.confirm !== 'studio_verifier_forget__confirm'
) {
  fail('the thing is not in the meta as written', JSON.stringify(meta.things))
}
const mini = meta.widgets?.find((widget) => widget.id === 'mini')
if (mini?.component !== './widgets/Mini.js') {
  fail('the widget is not in the meta as written', JSON.stringify(meta.widgets))
}
console.log(
  '✓ widgets, things and arranged screens reach the meta, project RPC sources and destructive actions included'
)

const pluginTypesPath = join(
  here,
  '.pikku',
  'addon',
  'screens',
  'pikku-plugin-types.gen.ts'
)
const pluginTypes = existsSync(pluginTypesPath)
  ? readFileSync(pluginTypesPath, 'utf8')
  : ''
if (
  !pluginTypes.includes('import type { RPCMap }') ||
  !pluginTypes.includes('"studio_verifier_health__title"')
) {
  fail('#pikku/addon/screens does not type definePlugin', pluginTypes)
}
const tsc = () => {
  const result = spawnSync(TSC, ['--noEmit', '-p', 'tsconfig.json'], {
    cwd: here,
    encoding: 'utf8',
  })
  return { status: result.status, output: `${result.stdout}${result.stderr}` }
}
const typed = tsc()
if (typed.status !== 0) fail('the fixture does not pass tsc', typed.output)
const expectTscFailure = (needle, message) => {
  const result = tsc()
  if (result.status === 0 || !result.output.includes(needle)) {
    fail(message, result.output)
  }
}
withFile(
  screensPath,
  (text) =>
    text.replace(
      "{ widget: 'mini', from: 'pending',",
      "{ widget: 'mini', from: 'pendng',"
    ),
  () =>
    expectTscFailure(
      'src/screens.ts',
      'a slot from naming no key of the source output passed tsc'
    )
)
withFile(
  screensPath,
  (text) =>
    text.replace(
      "title: 'studio_verifier_health__title',",
      "title: 'studio_verifier_health__titel',"
    ),
  () => expectTscFailure('src/screens.ts', 'an unknown message key passed tsc')
)
console.log(
  '✓ #pikku/addon/screens types definePlugin: a wrong from or an unknown key fails tsc'
)

withFile(
  enPath,
  (text) =>
    text.replace(
      '  "studio_verifier_verdict_wrong__headline": "{count} things went wrong",\n',
      ''
    ),
  () => expectFailure('PKU358', 'a slot copy key missing from en.json built')
)
console.log('✓ a slot copy key missing from messages/en.json fails with PKU358')

withFile(
  screensPath,
  (text) =>
    text.replace("          confirm: 'studio_verifier_forget__confirm',\n", ''),
  () => expectFailure('PKU345', 'a destructive action without confirm built')
)
withFile(
  screensPath,
  (text) => text.replace("'admin:flagPrune'", "'Admin::flagPrune'"),
  () => expectFailure('PKU345', 'a malformed project RPC name built')
)
console.log(
  '✓ a destructive action without confirm, or a malformed RPC name, fails with PKU345'
)

const verdictCopy = health?.slots?.[0]?.copy
const inboxAction = health?.actions?.find((action) => action.id === 'inbox')
if (
  verdictCopy?.why_timeout?.$ !== 'studio_verifier_why_timeout' ||
  verdictCopy?.wrong?.status?.text !== 'studio_verifier_verdict__status' ||
  verdictCopy?.fig_pending?.label !== 'studio_verifier_fig_pending__label' ||
  inboxAction?.run !== 'go:/studio-verifier'
) {
  fail(
    'shared, nested and figure copy, or the go: action, is not in the meta as written',
    JSON.stringify(health, null, 2)
  )
}
withFile(
  screensPath,
  (text) => text.replace(/            fig_pending: \{\n[^}]*\},\n/, ''),
  () =>
    expectTscFailure(
      'src/screens.ts',
      'a figure the source returns with no wording passed tsc'
    )
)
console.log(
  '✓ copy shared through a const, nested texts, `$`, figures and a go: action reach the meta; an unworded figure fails tsc'
)

withFile(
  enPath,
  (text) =>
    text.replace('  "studio_verifier_verdict__status": "{status}",\n', ''),
  () => expectFailure('PKU358', 'a nested copy key missing from en.json built')
)
withFile(
  enPath,
  (text) =>
    text.replace(
      '  "studio_verifier_mini__description": "How many items wait",\n',
      ''
    ),
  () =>
    expectFailure(
      'PKU358',
      'a widget description key missing from en.json built'
    )
)
console.log(
  '✓ a nested copy key or a widget description key missing from messages/en.json fails with PKU358'
)

withFile(
  screensPath,
  (text) => text.replace("'go:/studio-verifier'", "'go:studio-verifier'"),
  () => expectFailure('PKU345', 'a go: action without a leading slash built')
)
console.log('✓ a go: action without a leading slash fails with PKU345')

const inbox = meta.screens.find((screen) => screen.path === '/studio-verifier')
if (inbox?.defaultChat !== false) {
  fail('defaultChat: false is not in the screens meta', JSON.stringify(inbox))
}
const quiet = meta.screens.filter(
  (screen) => screen.path !== '/studio-verifier'
)
if (quiet.some((screen) => 'defaultChat' in screen)) {
  fail('a screen that did not declare defaultChat has one in the meta')
}
console.log(
  '✓ a screen agent is recorded, and defaultChat: false reaches the meta (an undeclared one does not)'
)

withFile(
  screensPath,
  (text) => text.replace("agent: 'helper',", "agent: 'Not_A_Name',"),
  () =>
    withPackageFiles(['dist', 'messages'], () => {
      const result = pikkuAll()
      if (result.status === 0 || !result.output.includes('PKU365')) {
        fail('an invalid agent built', result.output)
      }
      if (result.output.includes('PKU366')) {
        fail('an invalid agent also drew PKU366', result.output)
      }
    })
)
console.log('✓ an invalid agent fails with PKU365, and only PKU365')

/** Sets package.json "files" for the length of the check. */
function withPackageFiles(files, check) {
  withFile(
    packagePath,
    (text) => {
      const pkg = JSON.parse(text)
      pkg.files = files
      return `${JSON.stringify(pkg, null, 2)}\n`
    },
    check
  )
}

const withSkill = (check) => {
  const dir = join(here, 'skills', 'inbox-triage')
  mkdirSync(dir, { recursive: true })
  try {
    writeFileSync(join(dir, 'SKILL.md'), '# Inbox triage\n')
    check()
  } finally {
    rmSync(join(here, 'skills'), { recursive: true, force: true })
  }
}

const expectPasses = (message) => {
  const result = pikkuAll()
  if (result.status !== 0 || result.output.includes('PKU366')) {
    fail(message, result.output)
  }
}

withPackageFiles(['dist', 'messages'], () =>
  expectFailure(
    'does not list agents/',
    'a "files" list without agents/ built with a screen agent'
  )
)
console.log('✓ "files" without agents/ fails with PKU366 for a valid agent')

withPackageFiles(['dist', 'messages', 'agents'], () =>
  withSkill(() =>
    expectFailure(
      'does not list it; add "skills" to it so the published addon ships its skills',
      'a "files" list without skills/ built with skills/<x>/SKILL.md present'
    )
  )
)
console.log(
  '✓ "files" without skills/ fails with PKU366 when the addon has skills'
)

withPackageFiles(['dist', 'messages', 'agents/', 'skills/**'], () =>
  withSkill(() => expectPasses('"files" covering agents/ and skills/ failed'))
)
if ('files' in JSON.parse(readFileSync(packagePath, 'utf8'))) {
  fail('the verifier package.json must have no "files" for this check')
}
withSkill(() => expectPasses('a package with no "files" failed'))
console.log('✓ no PKU366 when "files" covers agents/ and skills/, or is absent')

const attentionMetaPath = join(
  here,
  '.pikku',
  'addon',
  'attention',
  'pikku-attention-func-wirings-meta.gen.json'
)
const attentionFile = join(here, 'src', 'health.attention.ts')
if (!existsSync(attentionMetaPath))
  fail(`pikku all wrote no attention funcs meta at ${attentionMetaPath}`)
const attentionMeta = JSON.parse(readFileSync(attentionMetaPath, 'utf8'))
const attention = attentionMeta.attentionFuncsMeta?.['health.verdict']
if (
  !attention ||
  attention.every !== '1m' ||
  attention.schedule !== '*/1 * * * *' ||
  attention.exportedName !== 'healthAttention'
) {
  fail(
    'the attention funcs meta does not carry the declaration',
    JSON.stringify(attentionMeta, null, 2)
  )
}
console.log(
  '✓ a *.attention.ts func is discovered with its widget and schedule'
)

const addonJson = (path) =>
  JSON.parse(readFileSync(join(here, '.pikku', 'addon', path), 'utf8'))
const internalRPCs = addonJson('rpc/pikku-rpc-wirings-meta.internal.gen.json')
const healthFunc = addonJson('function/pikku-functions-meta.gen.json')[
  'healthAttention'
]
if (
  !('healthAttention' in internalRPCs) ||
  healthFunc?.expose ||
  healthFunc?.inputSchemaName !== 'HealthAttentionInput' ||
  ok.output.includes('PKU463')
) {
  fail(
    'an attention func is not an unexposed RPC with its declared contract',
    JSON.stringify({ internalRPCs, healthFunc }, null, 2)
  )
}
console.log('✓ an attention func is an unexposed RPC with a declared contract')

const attentionIndex = readFileSync(
  join(here, '.pikku', 'addon', 'attention', 'index.ts'),
  'utf8'
)
const attentionTypes = readFileSync(
  join(here, '.pikku', 'addon', 'attention', 'pikku-attention-types.gen.ts'),
  'utf8'
)
if (
  !attentionIndex.includes('pikku-attention-types.gen.js') ||
  !attentionTypes.includes('corePikkuAttentionFunc<Services>(config)')
) {
  fail(
    '#pikku/attention does not export a pikkuAttentionFunc typed with the project services',
    attentionTypes
  )
}
const bootstrap = readFileSync(
  join(here, '.pikku', 'addon', 'pikku-bootstrap.gen.ts'),
  'utf8'
)
if (!bootstrap.includes('./attention/pikku-attention-func-wirings.gen.js')) {
  fail('the bootstrap does not import the attention func wirings', bootstrap)
}
const registered = spawnSync(
  'bun',
  [
    '-e',
    `await import('./.pikku/addon/pikku-bootstrap.gen.ts')
const { pikkuState } = await import('@pikku/core/state')
const { getAttentionFuncs, InMemoryAttentionResultStore } = await import('@pikku/core/attention-func')
console.log(JSON.stringify({
  funcs: [...getAttentionFuncs().keys()],
  workflow: pikkuState(null, 'workflows', 'meta')['attention.health.verdict']?.name ?? null,
  scheduled: [...pikkuState(null, 'scheduler', 'tasks').keys()].filter((name) => /attention/i.test(name)),
}))`,
  ],
  { cwd: here, encoding: 'utf8' }
)
const registration = `${registered.stdout}`.trim().split('\n').at(-1)
if (
  registered.status !== 0 ||
  registration !==
    JSON.stringify({
      funcs: ['health.verdict'],
      workflow: null,
      scheduled: [],
    })
) {
  fail(
    'without scaffold.attention the bootstrap did not register the attention func, or scheduled something',
    `${registered.stdout}${registered.stderr}`
  )
}
console.log(
  '✓ #pikku/attention is typed, and the bootstrap registers the func without a workflow or a schedule'
)

// A deployed entry builds its workflow service, and so wires the workflow
// queues, before singleton services exist. An attention func is a plain
// function and registers no workflow, so wiring must neither throw nor warn
// that per-workflow queues are missing.
const wiredEarly = spawnSync(
  'bun',
  [
    '-e',
    `await import('./.pikku/addon/pikku-bootstrap.gen.ts')
const { pikkuState } = await import('@pikku/core/state')
const { InMemoryWorkflowService } = await import('@pikku/core/services/in-memory-workflow')
const warnings = []
console.warn = (message) => warnings.push(String(message))
let error = null
try {
  new InMemoryWorkflowService().wireQueueWorkers()
} catch (e) {
  error = e.message
}
pikkuState(null, 'package', 'singletonServices', {
  logger: { info() {}, warn: (message) => warnings.push(String(message)), error() {}, debug() {} },
})
new InMemoryWorkflowService().wireQueueWorkers()
console.log(JSON.stringify({
  workflow: pikkuState(null, 'workflows', 'meta')['attention.health.verdict']?.name ?? null,
  error,
  missingQueueWarning: warnings.some((w) => w.includes('no per-workflow orchestrator queues')),
}))`,
  ],
  { cwd: here, encoding: 'utf8' }
)
const wiring = `${wiredEarly.stdout}`.trim().split('\n').at(-1)
if (
  wiredEarly.status !== 0 ||
  wiring !==
    JSON.stringify({
      workflow: null,
      error: null,
      missingQueueWarning: false,
    })
) {
  fail(
    'wiring workflow queues before singleton services exist failed, or warned about missing queues',
    `${wiredEarly.stdout}${wiredEarly.stderr}`
  )
}
console.log(
  '✓ workflow queues wire before singleton services exist, without a missing-queue warning (an attention func has no workflow)'
)

// The addon only declares attention funcs. The app in host/ wires it, turns
// scaffold.attention on, and so runs them.
const configPath = join(here, 'pikku.config.json')
withFile(
  configPath,
  (source) =>
    JSON.stringify(
      { ...JSON.parse(source), scaffold: { attention: true } },
      null,
      2
    ),
  () => {
    const result = pikkuAll()
    if (
      result.status === 0 ||
      !result.output.includes('A scaffold belongs in the app')
    ) {
      fail('an addon with scaffold.attention was not refused', result.output)
    }
  }
)
rmSync(join(here, 'src', 'scaffold'), { recursive: true, force: true })
expectPasses(
  'the addon did not build again after scaffold.attention was removed'
)
console.log('✓ an addon that sets scaffold.attention is refused')

// Rebuilt here: the checks above leave the addon's output from a broken fixture.
expectPasses('the addon did not build before the app was checked')
const hostDir = join(here, 'host')
const inHost = (file, args) => {
  const result = spawnSync(file, args, { cwd: hostDir, encoding: 'utf8' })
  return { ...result, output: `${result.stdout}${result.stderr}` }
}
const host = inHost('node', [PIKKU, 'all'])
if (host.status !== 0 || host.output.includes('PKU463')) {
  fail(
    'pikku all failed in the app, or left a contract without a schema',
    host.output
  )
}
const hostTsc = inHost(TSC, ['--noEmit', '-p', 'tsconfig.json'])
if (hostTsc.status !== 0) {
  fail('the generated attention code does not type-check', hostTsc.output)
}
const hostJson = (path) =>
  JSON.parse(readFileSync(join(hostDir, '.pikku', path), 'utf8'))
const widgets = hostJson('schemas/schemas/GetAttentionInput.schema.json')
  .properties?.widget?.enum
if (JSON.stringify(widgets) !== JSON.stringify(['health.verdict'])) {
  fail(
    "getAttention does not take only the wired addon's widget ids",
    JSON.stringify(widgets)
  )
}
const variables = readFileSync(
  join(hostDir, '.pikku/variables/pikku-variables-meta.gen.json'),
  'utf8'
)
for (const id of [
  'ATTENTION_CHECK_TIMEOUT_MS',
  'ATTENTION_REFRESH_CONCURRENCY',
]) {
  if (!variables.includes(id)) {
    fail(`scaffold.attention did not declare ${id}`, variables)
  }
}
const ran = inHost('bun', [
  '-e',
  `await import('./.pikku/pikku-bootstrap.gen.ts')
const { getAttention, refreshAttention } = await import('./src/scaffold/attention/attention.gen.ts')
const { pikkuState } = await import('@pikku/core/state')
const { runScheduledTask } = await import('@pikku/core/scheduler')
const { InMemoryAttentionResultStore } = await import('@pikku/core/attention-func')
const attentionResults = new InMemoryAttentionResultStore()
const services = { attentionResults, logger: { info() {}, warn() {}, error() {}, debug() {} } }
pikkuState(null, 'package', 'singletonServices', services)
const input = { projectKey: 'p1', widget: 'health.verdict' }
const before = await getAttention.func(services, input, {})
const { rpcService } = await import('@pikku/core/rpc')
const rpc = rpcService.getContextRPCService(services, {})
await refreshAttention.func(services, input, { rpc })
await attentionResults.watch('p2', 'health.verdict')
await runScheduledTask({ name: 'pikkuAttentionRefresh' })
console.log(JSON.stringify({
  before,
  refreshed: (await getAttention.func(services, input, {}))?.status,
  timers: [...pikkuState(null, 'scheduler', 'tasks').values()].map((t) => [t.name, t.schedule]),
  ticked: (await attentionResults.get('p2', 'health.verdict'))?.status ?? null,
}))`,
])
if (
  ran.stdout.trim().split('\n').at(-1) !==
  JSON.stringify({
    before: null,
    refreshed: 'attention',
    timers: [['pikkuAttentionRefresh', '* * * * *']],
    ticked: 'attention',
  })
) {
  fail(
    "the app's one attention timer, or its calls, did not run the addon's func",
    ran.output
  )
}
console.log(
  "✓ the app gets one timer and typed calls that run a wired addon's attention funcs"
)

// Deployed per unit, the timer is a worker of its own: nothing names the
// addon's func, so its code has to be pulled in for it.
const plan = inHost('node', [
  PIKKU,
  'deploy',
  'plan',
  '--provider',
  'cloudflare',
])
if (plan.status !== 0) fail('the app did not build deploy units', plan.output)
const deployDir = join(hostDir, '.deploy', 'cloudflare')
const timerUnit = JSON.parse(
  readFileSync(join(deployDir, 'deployment-manifest.json'), 'utf8')
).scheduledTasks.find((task) => task.name === 'pikkuAttentionRefresh')?.unitName
if (!timerUnit) fail('the deploy plan has no unit for the timer', plan.output)
const worker = spawnSync(
  'bun',
  [
    '--preload',
    join(here, 'cloudflare-stub.mjs'),
    join(here, 'run-worker.mjs'),
    join(deployDir, 'units', timerUnit, 'bundle.js'),
  ],
  { cwd: here, encoding: 'utf8' }
)
if (!worker.stdout.includes('RESULT attention')) {
  fail(
    "the built timer worker did not run the addon's attention func",
    `${worker.stdout}${worker.stderr}`
  )
}
console.log("✓ the built timer worker runs a wired addon's attention func")

const expectAttentionError = (pattern, message) => {
  const result = pikkuAll()
  if (result.status === 0 || !pattern.test(result.output)) {
    fail(message, result.output)
  }
}
withFile(
  attentionFile,
  (source) => source.replace("'health.verdict'", "'wellness.verdict'"),
  () =>
    expectAttentionError(
      /'wellness' is not one of .*arranged screens \(health\)/,
      'an attention widget on an unknown screen did not fail the build, naming the plugin'
    )
)
withFile(
  attentionFile,
  (source) => source.replace("'health.verdict'", "'health.nothing'"),
  () =>
    expectAttentionError(
      /screen 'health' of .* has no slot 'nothing'/,
      'an attention widget on an unknown slot did not fail the build'
    )
)
console.log(
  "✓ an attention widget outside the plugin's arranged screens fails the build"
)
withFile(
  attentionFile,
  (source) => source.replace("every: '1m'", "every: '30s'"),
  () =>
    expectAttentionError(
      /every: '30s'/,
      'an attention every of seconds did not fail the build'
    )
)
console.log(
  '✓ an attention every the schedule cannot be built from fails the build'
)
withFile(
  attentionFile,
  (source) =>
    `${source}
export const healthAttentionAgain = pikkuAttentionFunc({
  widget: 'health.verdict',
  every: '5m',
  func: async () => undefined,
})
`,
  () =>
    expectAttentionError(
      /'healthAttentionAgain' names widget 'health\.verdict', which 'healthAttention' already covers/,
      'two attention funcs for one widget did not fail the build'
    )
)
console.log('✓ two attention funcs for one widget fail the build')

const strayAttentionFile = join(here, 'src', 'stray-health.ts')
try {
  writeFileSync(
    strayAttentionFile,
    `import { pikkuAttentionFunc } from '../.pikku/addon/attention/index.js'

export const strayAttention = pikkuAttentionFunc({
  widget: 'health.verdict',
  every: '1m',
  func: async () => undefined,
})
`
  )
  expectAttentionError(
    /Attention func 'strayAttention' must live in a \*\.attention\.ts file/,
    'pikkuAttentionFunc outside a *.attention.ts file did not fail the build'
  )
} finally {
  rmSync(strayAttentionFile, { force: true })
}
console.log(
  '✓ pikkuAttentionFunc outside a *.attention.ts file fails the build'
)

const scaffoldRoot = mkdtempSync(join(tmpdir(), 'pikku-studio-scaffold-'))
try {
  const scaffold = spawnSync(
    'node',
    [
      PIKKU,
      'new',
      'addon',
      'inbox-kit',
      '--ui',
      '--dir',
      scaffoldRoot,
      '--build',
      'false',
    ],
    { cwd: here, encoding: 'utf8', env: { ...process.env, FORCE_COLOR: '0' } }
  )
  if (scaffold.status !== 0) {
    fail(
      `pikku new addon --ui exited with ${scaffold.status}`,
      `${scaffold.stdout}${scaffold.stderr}`
    )
  }
  const scaffoldPkg = join(scaffoldRoot, 'addon-inbox-kit', 'package.json')
  if (!existsSync(scaffoldPkg)) {
    fail(
      'pikku new addon --ui wrote no package.json',
      `${scaffold.stdout}${scaffold.stderr}`
    )
  }
  const pkg = JSON.parse(readFileSync(scaffoldPkg, 'utf8'))
  const studio = JSON.stringify(pkg.studio)
  const want = JSON.stringify({
    addon: 'inbox-kit',
    ui: './src',
    messages: './messages/{locale}.json',
  })
  if (studio !== want)
    fail(`the scaffold's studio block is ${studio}, not ${want}`)
  for (const dir of ['agents', 'skills']) {
    if (!pkg.files?.includes(dir)) {
      fail(
        `the scaffold's "files" leaves out ${dir}: ${JSON.stringify(pkg.files)}`
      )
    }
  }
} finally {
  rmSync(scaffoldRoot, { recursive: true, force: true })
}
console.log(
  '✓ pikku new addon --ui writes the studio block and ships agents and skills'
)
