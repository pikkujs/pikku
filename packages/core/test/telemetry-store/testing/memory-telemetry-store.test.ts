import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { MemoryTelemetryStore } from '../../../src/telemetry-store/testing/memory-telemetry-store.js'
import { conformance } from '../../../src/telemetry-store/testing/conformance.js'
import type { TelemetryStore } from '../../../src/telemetry-store/telemetry-store.types.js'

// The write half through the store's own append methods.
conformance(new MemoryTelemetryStore())

// A read-only store, seeded through the ingest callback: the path a cloud
// store takes, where ingest is not the store's to own.
const backing = new MemoryTelemetryStore()
const readOnly: TelemetryStore = {
  logs: (s, q) => backing.logs(s, q),
  logFacets: (s, q) => backing.logFacets(s, q),
  failures: (s, q) => backing.failures(s, q),
  metrics: (s, q) => backing.metrics(s, q),
  metricsSummary: (s, q) => backing.metricsSummary(s, q),
  trace: (s, id, q) => backing.trace(s, id, q),
  queueJobs: (s, q) => backing.queueJobs(s, q),
  functionMetrics: (s, q) => backing.functionMetrics(s, q),
  wireTypes: (s, q) => backing.wireTypes(s, q),
  wireRuns: (s, q) => backing.wireRuns(s, q),
  tail: (s, c, q) => backing.tail(s, c, q),
}
conformance(readOnly, {
  ingest: async (scope, data) => {
    await backing.appendLogs(scope, data.logs ?? [])
    await backing.appendSpans(scope, data.spans ?? [])
    await backing.appendMetrics(scope, data.metrics ?? [])
  },
})

// A store with no span tree: the span-derived tests are skipped, none faked.
const logsOnly = new MemoryTelemetryStore()
conformance(logsOnly, {
  spans: false,
  ingest: async (scope, data) => {
    assert.equal(
      data.spans?.length ?? 0,
      0,
      'no span reaches a spans:false store'
    )
    await logsOnly.appendLogs(scope, data.logs ?? [])
    await logsOnly.appendMetrics(scope, data.metrics ?? [])
  },
})

describe('MemoryTelemetryStore', () => {
  test('rejects a tail cursor it did not return', async () => {
    const store = new MemoryTelemetryStore()
    await assert.rejects(
      store.tail({ project: 'p', stage: 's' }, 'garbage', {}),
      RangeError
    )
  })
})
