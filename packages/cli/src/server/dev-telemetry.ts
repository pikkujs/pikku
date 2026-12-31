import { AsyncLocalStorage } from 'node:async_hooks'
import { basename } from 'path'
import { asContextStorage, createRuntimeTelemetry } from '@pikku/otel'
import type { OtlpLivePublish } from '@pikku/core/otlp/runs'
import type { RuntimeTelemetry } from '@pikku/otel'
import { ConsoleLogger } from '@pikku/core/services'

export interface DevTelemetryOptions {
  /** `inline` serves from this process; `parent` only supervises backends, which serve and send their own telemetry. */
  mode: 'inline' | 'parent'
  env: NodeJS.ProcessEnv
  rootDir: string
  /** The backend this process serves, when it serves one of several. */
  backend?: string
  version?: string
  publishRuns?: OtlpLivePublish
}

/**
 * The runtime telemetry of `pikku dev`, built from `PIKKU_OTLP_*` exactly as `pikku serve` builds its own. A process that only
 * supervises gets `PIKKU_TELEMETRY=0`, so it is inert and sends nothing; the backends it starts inherit the variables and send.
 * When one of several backends is served, its service name carries the backend (`<name>.<backend>`), so the backends of one dev
 * server can be told apart in the store; `PIKKU_PROJECT` and `PIKKU_STAGE` still name the project and stage for all of them.
 */
export const createDevTelemetry = (
  options: DevTelemetryOptions
): RuntimeTelemetry => {
  const env: NodeJS.ProcessEnv =
    options.mode === 'inline' ? { ...options.env } : { PIKKU_TELEMETRY: '0' }
  const name =
    env.OTEL_SERVICE_NAME?.trim() ||
    env.PIKKU_OTLP_SERVICE_NAME?.trim() ||
    env.PIKKU_PROJECT?.trim() ||
    basename(options.rootDir)
  if (options.backend) {
    env.OTEL_SERVICE_NAME = `${name}.${options.backend}`
  }
  return createRuntimeTelemetry(env, {
    logger: new ConsoleLogger(),
    serviceName: name,
    ...(options.version ? { version: options.version } : {}),
    contextStorage: asContextStorage(new AsyncLocalStorage()),
    publishRuns: options.publishRuns,
  })
}
