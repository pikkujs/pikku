import type { Logger } from '@pikku/core/services'
import { LogLevel } from '@pikku/core/services'
import type { PikkuChannel } from '@pikku/core/channel'
import type {
  ErrorCode,
  CodedDiagnostic,
  DiagnosticSeverity,
} from '@pikku/inspector'

/**
 * Log message structure sent through the channel
 */
export interface ForwardedLogMessage {
  message: string
  level: 'trace' | 'debug' | 'info' | 'warn' | 'error'
  type?: string
}

/**
 * A logger implementation that forwards log messages to a CLI channel
 * instead of logging to console directly.
 */
export class CLILoggerForwarder implements Logger {
  private level: LogLevel = LogLevel.info
  private silent: boolean = false

  constructor(
    private logger: Logger,
    private channel: PikkuChannel<unknown, any>
  ) {}

  setLevel(level: LogLevel): void {
    this.level = level
  }

  setSilent(silent: boolean): void {
    this.silent = silent
  }

  isSilent(): boolean {
    return this.silent
  }

  private log(
    level: ForwardedLogMessage['level'],
    logLevel: LogLevel,
    messageOrObj: string | Record<string, any> | Error,
    type?: string
  ) {
    if (this.level > logLevel || this.silent) return

    let message: string

    if (messageOrObj instanceof Error) {
      this.logger.error(messageOrObj.toString())
      message = messageOrObj.message
    } else if (typeof messageOrObj === 'object') {
      if (
        'message' in messageOrObj &&
        typeof messageOrObj.message === 'string'
      ) {
        message = messageOrObj.message
        type = type || (messageOrObj.type as string)
      } else {
        message = JSON.stringify(messageOrObj)
      }
    } else {
      message = messageOrObj
    }

    // Not awaited (log methods are synchronous); a failed forward is reported
    // on the underlying logger, never back through this one.
    Promise.resolve(this.channel.send({ message, level, type })).catch((e) =>
      this.logger.error(`Failed to forward log message: ${e?.message ?? e}`)
    )
  }

  info(messageOrObj: string | Record<string, any>, ..._meta: any[]) {
    this.log('info', LogLevel.info, messageOrObj)
  }

  error(messageOrObj: string | Record<string, any> | Error, ..._meta: any[]) {
    this.log('error', LogLevel.error, messageOrObj)
  }

  warn(messageOrObj: string | Record<string, any>, ..._meta: any[]) {
    this.log('warn', LogLevel.warn, messageOrObj)
  }

  debug(message: string, ..._meta: any[]) {
    this.log('debug', LogLevel.debug, message)
  }

  trace(message: string, ..._meta: any[]) {
    this.log('trace', LogLevel.trace, message)
  }

  diagnostic({ severity, code, message }: CodedDiagnostic) {
    // Delegate tracking to the underlying CLILogger so the build gate still
    // sees diagnostics emitted through the forwarder, then forward to the
    // channel for display.
    ;(this.logger as any).diagnostic?.({ severity, code, message })
    const url = `https://pikku.dev/docs/pikku-cli/errors/${code.toLowerCase()}`
    const formattedMessage = `[${code}] ${message}\n  → ${url}`
    if (severity === 'warn') this.warn(formattedMessage)
    else this.error(formattedMessage)
  }

  critical(code: ErrorCode, message: string) {
    this.diagnostic({ severity: 'critical', code, message })
  }

  // Both delegate: the underlying logger owns the diagnostic list, so a pass
  // opened here has to be opened there or the superseded pass is never dropped.
  beginValidationPass() {
    ;(this.logger as any).beginValidationPass?.()
  }

  endValidationPass() {
    ;(this.logger as any).endValidationPass?.()
  }

  hasTrackedDiagnostic(code: string): boolean {
    return (this.logger as any).hasTrackedDiagnostic?.(code) ?? false
  }

  hasCriticalErrors(): boolean {
    // The underlying logger (CLILogger) tracks critical errors
    return (this.logger as any).hasCriticalErrors?.() ?? false
  }

  hasBlockingDiagnostics(): boolean {
    // The underlying logger (CLILogger) owns failOn + diagnostic tracking
    return (this.logger as any).hasBlockingDiagnostics?.() ?? false
  }

  blockingSeverities(): DiagnosticSeverity[] {
    return (this.logger as any).blockingSeverities?.() ?? []
  }
}
