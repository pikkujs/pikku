import { createNoopMeter, type Meter } from '@opentelemetry/api'
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-proto'
import { OTLPLogExporter } from '@opentelemetry/exporter-logs-otlp-proto'
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-proto'
import { resourceFromAttributes } from '@opentelemetry/resources'
import {
  BatchSpanProcessor,
  type SpanProcessor,
} from '@opentelemetry/sdk-trace'
import {
  BatchLogRecordProcessor,
  LoggerProvider,
  type LogRecordProcessor,
} from '@opentelemetry/sdk-logs'
import {
  MeterProvider,
  PeriodicExportingMetricReader,
  type IMetricReader,
} from '@opentelemetry/sdk-metrics'
import { LogLevel, type Logger } from '@pikku/core/services'
import { NOOP_TRACER, type TraceContext, type Tracer } from '@pikku/core/trace'
import { parseOtlpEndpoint, type ContextStorage } from '@pikku/core/otlp'
import {
  createOtlpLive,
  type OtlpLive,
  type OtlpLivePublish,
} from '@pikku/core/otlp/runs'
import { createTraceProvider, HttpOutcomes } from './otlp-tracer.js'
import { OtlpLogger } from './otlp-logger.js'
import { PikkuLiveRunsProcessor } from './live-runs-processor.js'
import { startProcessMetrics } from './process-metrics.js'

export interface RuntimeTelemetryOptions {
  logger: Logger
  serviceName: string
  version?: string
  contextStorage?: ContextStorage
  publishRuns?: OtlpLivePublish
  spanProcessors?: SpanProcessor[]
  logProcessors?: LogRecordProcessor[]
  metricReaders?: IMetricReader[]
}

export interface RuntimeTelemetry {
  enabled: boolean
  otlpLive?: OtlpLive
  tracer: Tracer
  logger: Logger
  metrics: Meter
  currentTrace(): TraceContext | undefined
  recordSqlText: boolean
  flush(): Promise<void>
  close(): Promise<void>
}

type Env = Record<string, string | undefined>

const LEVELS: Record<string, LogLevel> = {
  trace: LogLevel.trace,
  debug: LogLevel.debug,
  info: LogLevel.info,
  warn: LogLevel.warn,
  error: LogLevel.error,
  critical: LogLevel.critical,
}

const HEADER_NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/

/**
 * `k=v,k2=v2` with percent-encoded values (so a value may hold `,` or `=`).
 * Throws on a malformed entry: a header that is silently dropped would send
 * telemetry to the wrong database.
 */
export const parseOtlpHeaders = (
  raw: string | undefined,
  variable = 'PIKKU_OTLP_HEADERS'
): Record<string, string> => {
  const headers: Record<string, string> = {}
  for (const entry of (raw ?? '').split(',')) {
    if (entry.trim() === '') continue
    const at = entry.indexOf('=')
    const name = (at < 0 ? entry : entry.slice(0, at)).trim()
    if (at < 0 || !HEADER_NAME.test(name)) {
      throw new Error(`${variable} must be comma-separated name=value pairs`)
    }
    let value: string
    try {
      value = decodeURIComponent(entry.slice(at + 1).trim())
    } catch {
      throw new Error(`${variable} has a bad percent-encoding for ${name}`)
    }
    if (/[\r\n]/.test(value)) {
      throw new Error(`${variable} value for ${name} contains a line break`)
    }
    headers[name] = value
  }
  return headers
}

function positive(env: Env, key: string) {
  const value = env[key]?.trim()
  if (!value) return undefined
  const n = Number(value)
  if (!Number.isSafeInteger(n) || n <= 0)
    throw new Error(key + ' must be a positive integer')
  return n
}

function batch(env: Env, prefix: string) {
  return {
    maxQueueSize: positive(env, prefix + '_MAX_QUEUE_SIZE'),
    maxExportBatchSize: positive(env, prefix + '_MAX_EXPORT_BATCH_SIZE'),
    scheduledDelayMillis: positive(env, prefix + '_SCHEDULE_DELAY'),
    exportTimeoutMillis: positive(env, prefix + '_EXPORT_TIMEOUT'),
  }
}

function destination(env: Env, signal: 'TRACES' | 'LOGS' | 'METRICS') {
  const prefix = 'OTEL_EXPORTER_OTLP_' + signal
  const endpoint = env[prefix + '_ENDPOINT']?.trim()
  const base =
    env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim() || env.PIKKU_OTLP_ENDPOINT?.trim()
  if (!endpoint && !base) return
  const target = parseOtlpEndpoint(
    endpoint || base!,
    env.PIKKU_OTLP_ALLOW_REMOTE === '1'
  )
  const url = endpoint
    ? target.href
    : target.href.replace(/\/$/, '') + '/v1/' + signal.toLowerCase()
  const headers: Record<string, string> = {}
  for (const key of [
    'PIKKU_OTLP_HEADERS',
    'OTEL_EXPORTER_OTLP_HEADERS',
    'PIKKU_OTLP_' + signal + '_HEADERS',
    prefix + '_HEADERS',
  ]) {
    Object.assign(headers, parseOtlpHeaders(env[key], key))
  }
  return {
    url,
    headers,
    timeoutMillis:
      positive(env, prefix + '_TIMEOUT') ??
      positive(env, 'OTEL_EXPORTER_OTLP_TIMEOUT'),
  }
}

export function createRuntimeTelemetry(
  env: Env,
  options: RuntimeTelemetryOptions
): RuntimeTelemetry {
  const off =
    ['0', 'false', 'off'].includes(
      env.PIKKU_TELEMETRY?.trim().toLowerCase() ?? ''
    ) || env.OTEL_SDK_DISABLED?.trim().toLowerCase() === 'true'
  const inert: RuntimeTelemetry = {
    enabled: !off,
    tracer: NOOP_TRACER,
    metrics: createNoopMeter(),
    logger: options.logger,
    currentTrace: () => undefined,
    recordSqlText: !off && env.PIKKU_OTLP_SQL_TEXT === '1',
    flush: async () => {},
    close: async () => {},
  }
  if (off) return inert

  const traces = destination(env, 'TRACES')
  const logs = destination(env, 'LOGS')
  const metrics = destination(env, 'METRICS')
  const spanProcessors = [...(options.spanProcessors ?? [])]
  const processors = [...(options.logProcessors ?? [])]
  const readers = [...(options.metricReaders ?? [])]
  if (
    !traces &&
    !logs &&
    !metrics &&
    !options.publishRuns &&
    !spanProcessors.length &&
    !processors.length &&
    !readers.length
  )
    return inert

  const project = env.PIKKU_PROJECT?.trim()
  const stage = env.PIKKU_STAGE?.trim()
  const serviceName =
    env.OTEL_SERVICE_NAME?.trim() ||
    env.PIKKU_OTLP_SERVICE_NAME?.trim() ||
    project ||
    options.serviceName
  const resource = resourceFromAttributes({
    'service.name': serviceName,
    ...(options.version && { 'service.version': options.version }),
    ...(stage && {
      'deployment.environment.name': stage,
      'pikku.stage': stage,
    }),
    ...(project && { 'pikku.project': project }),
  })
  const traceBatch = traces && batch(env, 'OTEL_BSP')
  const logBatch = logs && batch(env, 'OTEL_BLRP')
  if (metrics)
    readers.push(
      new PeriodicExportingMetricReader({
        exporter: new OTLPMetricExporter(metrics),
        exportIntervalMillis: positive(env, 'OTEL_METRIC_EXPORT_INTERVAL'),
        exportTimeoutMillis: positive(env, 'OTEL_METRIC_EXPORT_TIMEOUT'),
      })
    )

  const meterProvider = new MeterProvider({ resource, readers })
  if (traces)
    spanProcessors.push(
      new BatchSpanProcessor({
        selfObsMeterProvider: meterProvider,
        ...traceBatch,
        exporter: new OTLPTraceExporter(traces),
      })
    )
  if (logs)
    processors.push(
      new BatchLogRecordProcessor({
        selfObsMeterProvider: meterProvider,
        ...logBatch,
        exporter: new OTLPLogExporter(logs),
      })
    )
  const otlpLive = options.publishRuns
    ? createOtlpLive({
        serviceName,
        publish: options.publishRuns,
        logger: options.logger,
      })
    : undefined
  if (otlpLive) spanProcessors.push(new PikkuLiveRunsProcessor(otlpLive))
  const bootId = env.PIKKU_OTLP_OUTCOME_PRODUCER?.trim()
  const { provider, tracer } = createTraceProvider(
    { resource, spanProcessors },
    options.contextStorage,
    bootId ? new HttpOutcomes(bootId) : undefined
  )
  const logProvider = new LoggerProvider({ resource, processors })
  const meter = meterProvider.getMeter('@pikku/core')
  const stop = readers.length ? startProcessMetrics(meter) : undefined
  const level = env.PIKKU_OTLP_LOG_LEVEL?.trim().toLowerCase() ?? ''
  if (level && !Object.hasOwn(LEVELS, level))
    options.logger.warn('PIKKU_OTLP_LOG_LEVEL is not a log level, using info')
  const logger = processors.length
    ? new OtlpLogger(options.logger, logProvider.getLogger('@pikku/core'), {
        minLevel: Object.hasOwn(LEVELS, level) ? LEVELS[level] : LogLevel.info,
        fields: env.PIKKU_OTLP_LOG_FIELDS === '1',
        currentContext: () => tracer.currentContext(),
        contextAttributes: (context) => tracer.attributesOf(context),
      })
    : options.logger
  const providers = [provider, logProvider]
  let closing: Promise<void> | undefined
  const finish = async (method: 'forceFlush' | 'shutdown') => {
    const results = await Promise.allSettled(
      providers.map(async (p) => p[method]())
    )
    const [metricsResult] = await Promise.allSettled([meterProvider[method]()])
    if (
      metricsResult?.status === 'rejected' ||
      results.some((r) => r.status === 'rejected')
    )
      options.logger.warn('OpenTelemetry ' + method + ' failed')
  }
  return {
    ...inert,
    tracer,
    logger,
    metrics: meter,
    otlpLive,
    currentTrace: () => tracer.currentContext(),
    flush: () => closing ?? finish('forceFlush'),
    close() {
      closing ??= finish('shutdown').finally(() => stop?.())
      return closing
    },
  }
}
