import type { Meter } from '@opentelemetry/api'

const LOOP_RESOLUTION_MS = 20

interface LoopDelay {
  enable(): void
  disable(): void
  reset(): void
  readonly mean: number
}

/** The slice of `process` the sampler reads; absent on an edge runtime. */
interface ProcessLike {
  cpuUsage(): { user: number; system: number }
  memoryUsage(): { rss: number; heapUsed: number }
  getBuiltinModule?: (id: string) => unknown
}

/**
 * `monitorEventLoopDelay` is Node-only. It is reached through
 * `process.getBuiltinModule` rather than an import so this module bundles for
 * runtimes that have no `node:perf_hooks`; where it is missing, loop lag is
 * simply not sampled.
 */
const eventLoopMonitor = (proc: ProcessLike): LoopDelay | undefined => {
  try {
    const perfHooks = proc.getBuiltinModule?.('node:perf_hooks') as
      | {
          monitorEventLoopDelay?: (options: { resolution: number }) => LoopDelay
        }
      | undefined
    return perfHooks?.monitorEventLoopDelay?.({
      resolution: LOOP_RESOLUTION_MS,
    })
  } catch {
    return undefined
  }
}

export const startProcessMetrics = (meter: Meter) => {
  const proc = (globalThis as { process?: ProcessLike }).process
  if (!proc?.cpuUsage || !proc.memoryUsage) return () => {}
  const loop = eventLoopMonitor(proc)
  loop?.enable()
  let lastWall = performance.now()
  let lastCpu = proc.cpuUsage()
  const cpu = meter.createObservableGauge('process.cpu.utilization', {
    unit: '1',
  })
  const rss = meter.createObservableGauge('process.memory.rss', { unit: 'By' })
  const heap = meter.createObservableGauge('process.heap.used', { unit: 'By' })
  const lag = meter.createObservableGauge('eventloop.lag', { unit: 'ms' })
  const instruments = [cpu, rss, heap, lag]
  const sample: Parameters<Meter['addBatchObservableCallback']>[0] = (
    result
  ) => {
    const wall = performance.now()
    const { user, system } = proc.cpuUsage()
    const delta = user + system - lastCpu.user - lastCpu.system
    const elapsedUs = (wall - lastWall) * 1000
    const memory = proc.memoryUsage()
    result.observe(cpu, elapsedUs > 0 ? Math.max(0, delta / elapsedUs) : 0)
    result.observe(rss, memory.rss)
    result.observe(heap, memory.heapUsed)
    if (loop) {
      result.observe(
        lag,
        Number.isFinite(loop.mean)
          ? Math.max(0, loop.mean / 1e6 - LOOP_RESOLUTION_MS)
          : 0
      )
      loop.reset()
    }
    lastWall = wall
    lastCpu = { user, system }
  }
  meter.addBatchObservableCallback(sample, instruments)
  return () => {
    meter.removeBatchObservableCallback(sample, instruments)
    loop?.disable()
  }
}
