// Fires the scheduled handler of the built timer worker given as argv[2] and
// prints what it stored for a project that had asked.
import { pathToFileURL } from 'node:url'
import { InMemoryAttentionResultStore } from '@pikku/core/attention-func'

const store = new InMemoryAttentionResultStore()
globalThis.attentionResults = store
await store.watch('p1', 'health.verdict')

const Worker = (await import(pathToFileURL(process.argv[2]).href)).default
const waits = []
const ctx = {
  waitUntil: (promise) => waits.push(promise),
  passThroughOnException() {},
}
// The stubbed WorkerEntrypoint keeps no arguments, so set what it would.
const worker = new Worker(ctx, {})
worker.ctx = ctx
worker.env = {}
await worker.scheduled({
  cron: '* * * * *',
  scheduledTime: Date.now(),
  noRetry() {},
})
await Promise.all(waits)

const stored = await store.get('p1', 'health.verdict')
console.log(`RESULT ${stored?.status ?? 'none'}`)
