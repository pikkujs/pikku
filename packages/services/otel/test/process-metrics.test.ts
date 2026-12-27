import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  InMemoryMetricExporter,
  MeterProvider,
  PeriodicExportingMetricReader,
  AggregationTemporality,
} from '@opentelemetry/sdk-metrics'
import { startProcessMetrics } from '../src/process-metrics.js'

test('process gauges use the SDK collection interval and detach at shutdown', async () => {
  const exporter = new InMemoryMetricExporter(AggregationTemporality.DELTA)
  const provider = new MeterProvider({
    readers: [new PeriodicExportingMetricReader({ exporter })],
  })
  const stop = startProcessMetrics(provider.getMeter('test'))
  try {
    await provider.forceFlush()
    const gauges = exporter.getMetrics()[0]!.scopeMetrics[0]!.metrics
    const names = gauges.map((g) => g.descriptor.name)
    for (const name of [
      'process.memory.rss',
      'process.cpu.utilization',
      'process.heap.used',
      'eventloop.lag',
    ])
      assert.ok(names.includes(name), name)
    stop()
    exporter.reset()
    await provider.forceFlush()
    assert.equal(exporter.getMetrics().flatMap((m) => m.scopeMetrics).length, 0)
  } finally {
    stop()
    await provider.shutdown()
  }
})
