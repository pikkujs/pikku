import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'

const rss = () => Math.round(process.memoryUsage().rss / 1024 / 1024)
const before = rss()
const started = performance.now()
const { AddonBroker, connectors } = await import('../dist/index.js')
const { loadConnector } = await import('../dist/catalogue.js')
const boot = performance.now() - started
const idle = rss()
const name = '@pikku/addon-google-sheets'
const scope = { projectId: 'demo', organizationId: 'test' }
const consumer = { ...scope, purpose: 'research', runId: 'bench' }
const host = {
  authorize: async () => 'allow',
  audit: { audit: async () => {} },
}
const broker = new AddonBroker(host)
let sent = 0
const grant = broker.grant(
  {
    ...scope,
    credential: 'googleSheets',
    id: 'fake',
    scopes: ['read'],
    read: async () => 'synthetic',
  },
  {
    packageName: name,
    operation: 'valuesGet',
    method: 'GET',
    effect: 'read',
    credential: 'googleSheets',
    scopes: ['read'],
    input: (spreadsheetId) => ({ spreadsheetId, range: 'A1:B2' }),
    variables: { GOOGLE_SHEETS_BASE_URL: 'https://sheets.googleapis.com' },
    url: (id) =>
      'https://sheets.googleapis.com/v4/spreadsheets/' + id + '/values/A1:B2',
    send: async () => {
      sent++
      return Response.json({ values: [['demo']] })
    },
    project: (data) => data.values,
  },
  {
    consumer,
    resource: 'fake',
    expiresAt: Date.now() + 60000,
    actorId: 'owner',
    initiator: 'agent',
  }
)
const tools = grant.forConsumer(consumer)
const invoke = () => tools.execute(tools.operations[0])
const first = performance.now()
assert.deepEqual(await invoke(), [['demo']])
const cold = performance.now() - first
const one = rss()
const handlers = await loadConnector(name)
const keys = [...handlers.keys()]
const samples = 1_000_000
let hits = 0
const start = performance.now()
for (let i = 0; i < samples; i++)
  if (handlers.get(keys[i % keys.length])) hits++
const lookupNs = ((performance.now() - start) * 1e6) / samples
assert.equal(hits, samples)
const count = 10_000
const cpuStart = process.cpuUsage()
const warmStart = performance.now()
for (let i = 0; i < count; i++) await invoke()
const warmUs = ((performance.now() - warmStart) * 1e3) / count
const cpu = process.cpuUsage(cpuStart)
assert.equal(sent, count + 1)
console.log({
  installed: connectors.length,
  bootMs: boot,
  firstCallMs: cold,
  baseMiB: before,
  idleMiB: idle,
  oneLoadedMiB: one,
  lookupNs,
  warmUs,
  cpuUsPerCall: (cpu.user + cpu.system) / count,
})
if (process.argv.includes('--all')) {
  const full = performance.now()
  let functions = 0
  const unsupported = []
  for (const { name } of connectors) {
    const catalogue = await loadConnector(name)
    if (!catalogue.size) unsupported.push(name)
    functions += catalogue.size
  }
  global.gc?.()
  console.log({
    functions,
    unsupported,
    allMs: performance.now() - full,
    allMiB: rss(),
  })
}
