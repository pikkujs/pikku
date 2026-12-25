import { writeFileSync } from 'node:fs'
import chalk from 'chalk'
import type { Logger } from '@pikku/core/services'
import type { Safe } from '@pikku/core/classification'
import { LogLevel } from '@pikku/core/services'
import { isExpectedError } from '@pikku/core/errors'
import type {
  ErrorCode,
  DiagnosticSeverity,
  CodedDiagnostic,
} from '@pikku/inspector'
import { LOGGED_ERROR_CODE } from '../utils/codegen-failure.js'

// Compact one-line wordmark — the old multi-line ASCII art got cropped in
// short/narrow AI-agent panes. Coloured directly (not via the blue `info`
// path) so the cyan/bold render correctly.
const logo = `${chalk.cyan('◇◆')} ${chalk.bold('pikku')} ${chalk.cyan.bold('::')}`

const BASE_ERROR_URL = 'https://pikku.dev/docs/pikku-cli/errors'
const ANSI_ESCAPE_REGEX = /\x1B\[[0-?]*[ -/]*[@-~]/g
export type CLIOutputMode = 'text' | 'json'

/**
 * The structured form a CLI log line may take. The `Record<string, any>` arm
 * mirrors the `Logger` interface, which admits any object as a message.
 */
export type CLILogMessage =
  | string
  | { message: string; type?: string; data?: Record<string, unknown> }
  | Record<string, any>

export class CLILogger implements Logger {
  private silent: boolean
  private level: LogLevel = LogLevel.info // default to info level
  private diagnostics: CodedDiagnostic[] = []
  // Diagnostics recorded by the validation pass currently open, tracked apart
  // from the rest so a superseded pass can be dropped without touching what a
  // generator or a command reported outside one.
  private validationDiagnostics: CodedDiagnostic[] = []
  private loggedErrors: CodedDiagnostic[] = []
  private inValidationPass = false
  // Severities that should fail the build. Critical always blocks; error/warn
  // are opt-in via --fail-on-error / --fail-on-warn.
  private failOn: Set<DiagnosticSeverity> = new Set<DiagnosticSeverity>([
    'critical',
  ])
  private outputMode: CLIOutputMode = 'text'
  private jsonFlushHookRegistered = false

  constructor({
    logLogo,
    silent = false,
  }: {
    logLogo: boolean
    silent?: boolean
  }) {
    this.silent = silent
    if (logLogo && !silent) {
      this.logLogo()
    }
  }

  setLevel(level: LogLevel): void {
    this.level = level
  }

  setSilent(silent: boolean): void {
    this.silent = silent
  }

  setOutputMode(mode: CLIOutputMode): void {
    this.outputMode = mode
    if (mode === 'json') {
      this.ensureJSONFlushHook()
    }
  }

  getOutputMode(): CLIOutputMode {
    return this.outputMode
  }

  isSilent(): boolean {
    return this.silent
  }

  private normalizeMessage(message: unknown): string {
    const str =
      typeof message === 'string'
        ? message
        : message instanceof Error
          ? (message.stack ?? message.message)
          : typeof message === 'object' && message !== null
            ? JSON.stringify(message)
            : String(message)
    if (this.outputMode === 'json') {
      return str.replace(ANSI_ESCAPE_REGEX, '')
    }
    return str
  }

  private writeJSONLine(payload: Record<string, unknown>): void {
    // Logs go to stderr so stdout is reserved for command data output.
    // This lets consumers pipe `pikku <cmd> --json | jq` or
    // `pikku meta context --json | pikku plan ingest -` without log noise.
    process.stderr.write(`${JSON.stringify(payload)}\n`)
  }

  private ensureJSONFlushHook(): void {
    if (this.jsonFlushHookRegistered) return
    this.jsonFlushHookRegistered = true
    process.once('beforeExit', () => this.flushJSONBuffer())
    process.once('exit', () => this.flushJSONBuffer())
  }

  // NDJSON records are written synchronously in `emit` so consumers can
  // stream output; nothing is buffered. Kept as a no-op because the
  // beforeExit/exit hooks installed by `ensureJSONFlushHook` still
  // reference it, and external callers may rely on the signature.
  flushJSONBuffer(): void {}

  private emit(
    level: 'debug' | 'info' | 'warn' | 'error' | 'critical',
    message: string,
    type?: string,
    code?: ErrorCode,
    data?: Record<string, unknown>
  ): void {
    const normalizedMessage = this.normalizeMessage(message)
    if (this.outputMode === 'json') {
      this.writeJSONLine({
        level,
        message: normalizedMessage,
        ...(type ? { type } : {}),
        ...(code ? { code } : {}),
        ...(code ? { url: `${BASE_ERROR_URL}/${code.toLowerCase()}` } : {}),
        ...(data ? { data } : {}),
        timestamp: new Date().toISOString(),
      })
      return
    }

    if (level === 'error') {
      console.error(chalk.red(normalizedMessage))
      return
    }

    if (level === 'warn') {
      console.error(chalk.yellow(normalizedMessage))
      return
    }

    if (level === 'critical') {
      console.error(chalk.red.bold(normalizedMessage))
      return
    }

    let c = level === 'info' ? chalk.blue : chalk.gray
    if (type === 'success') {
      c = chalk.green
    } else if (type === 'timing' && level === 'info') {
      c = chalk.gray
    }
    console.log(c(normalizedMessage))
  }

  /**
   * Splits a log line into the parts `emit` needs.
   *
   * The public methods declare their message as `Safe<M>`, which distributes
   * over the `CLILogMessage` union and cannot be narrowed by `typeof`. The
   * guard's job is done once the call site has been checked, so the message is
   * converted back to its domain type here — in one place rather than in each
   * method.
   */
  private messageParts(message: Safe<CLILogMessage>) {
    const value = message as CLILogMessage
    return {
      msg: typeof value === 'string' ? value : value.message,
      type: typeof value === 'string' ? undefined : value.type,
      data: typeof value === 'string' ? undefined : value.data,
    }
  }

  info<M extends CLILogMessage, A extends unknown[]>(
    message: Safe<M>,
    ...__meta: { [K in keyof A]: Safe<A[K]> }
  ) {
    if (this.level > LogLevel.info || this.silent) return

    const { msg, type, data } = this.messageParts(message)
    this.emit('info', msg, type, undefined, data)
  }

  error<M extends CLILogMessage | Error, A extends unknown[]>(
    message: Safe<M>,
    ...__meta: { [K in keyof A]: Safe<A[K]> }
  ) {
    if (this.level > LogLevel.error) return
    this.recordLoggedError(message)
    if (message instanceof Error) {
      // An expected failure (a deliberate PikkuError, e.g. a build gate
      // tripping) — its message says everything, so don't dump the stack.
      // Anything else is an uncaught error: show the full trace to debug it.
      this.emit(
        'error',
        isExpectedError(message)
          ? message.message
          : (message.stack ?? message.message)
      )
      return
    }
    const { msg, type, data } = this.messageParts(message)
    this.emit('error', msg, type, undefined, data)
  }

  warn<M extends CLILogMessage, A extends unknown[]>(
    message: Safe<M>,
    ...__meta: { [K in keyof A]: Safe<A[K]> }
  ) {
    if (this.level > LogLevel.warn) return
    const { msg, type, data } = this.messageParts(message)
    this.emit('warn', msg, type, undefined, data)
  }

  debug<M extends CLILogMessage, A extends unknown[]>(
    message: Safe<M>,
    ...__meta: { [K in keyof A]: Safe<A[K]> }
  ) {
    if (this.level > LogLevel.debug || this.silent) return

    const { msg, type, data } = this.messageParts(message)
    this.emit('debug', msg, type, undefined, data)
  }

  diagnostic(entry: CodedDiagnostic) {
    const { severity, code, message } = entry
    const url = `${BASE_ERROR_URL}/${code.toLowerCase()}`
    const formattedMessage = `[${code}] ${message}\n  → ${url}`
    if (this.inValidationPass) {
      this.validationDiagnostics.push(entry)
    } else {
      this.diagnostics.push(entry)
    }
    this.persistDiagnostics()
    // critical → bold red, error → red, warn → yellow. Always printed so the
    // issue surfaces even when it doesn't fail the build.
    this.emit(severity, formattedMessage, undefined, code)
  }

  /** Sugar for `diagnostic({ severity: 'critical', code, message })`. */
  critical(
    code: ErrorCode,
    message: string,
    at?: Pick<CodedDiagnostic, 'file' | 'line' | 'column'>
  ) {
    this.diagnostic({ ...at, severity: 'critical', code, message })
  }

  /**
   * Configure which severities fail the build. Critical is always included.
   */
  setFailOn(severities: Iterable<DiagnosticSeverity>) {
    this.failOn = new Set<DiagnosticSeverity>(['critical', ...severities])
  }

  /**
   * Opens a validation pass, discarding what the previous one recorded.
   *
   * `pikku all` inspects several times over — generating the scaffold, the leaf
   * indexes and the type files each changes the source graph the next
   * inspection reads. Every full inspection re-runs every validator against
   * that graph, so the newest pass is the complete one and the ones before it
   * described input this run had not finished building yet. Keeping them made a
   * project whose roles reference scaffold-declared scopes fail on the pass
   * taken before its scaffold existed, while the pass taken after was clean.
   */
  beginValidationPass() {
    this.validationDiagnostics = []
    this.inValidationPass = true
    this.persistDiagnostics()
  }

  /** Closes the pass opened by `beginValidationPass`. */
  endValidationPass() {
    this.inValidationPass = false
  }

  /** Whether what still describes the source graph includes this code. */
  hasTrackedDiagnostic(code: ErrorCode) {
    return this.trackedDiagnostics().some((entry) => entry.code === code)
  }

  /**
   * Everything recorded outside a validation pass, plus the newest pass — which
   * is the only one that still describes the source graph as it now stands.
   */
  private trackedDiagnostics(): CodedDiagnostic[] {
    return [...this.diagnostics, ...this.validationDiagnostics]
  }

  /**
   * Hands the diagnostics to the watcher that started this codegen child. The
   * whole list each time, because a new validation pass replaces the last one.
   */
  private persistDiagnostics() {
    // oxlint-disable-next-line node/no-process-env -- read at a spot with no VariablesService in reach; follow-up to thread one through
    const file = process.env.PIKKU_DIAGNOSTICS_FILE
    if (!file) return
    writeFileSync(
      file,
      JSON.stringify([...this.trackedDiagnostics(), ...this.loggedErrors])
    )
  }

  /**
   * A failed run has to say why, and most of its reasons are uncoded errors that
   * nothing tells apart from a warning once they are on stderr.
   */
  private recordLoggedError(message: unknown) {
    // oxlint-disable-next-line node/no-process-env -- read at a spot with no VariablesService in reach; follow-up to thread one through
    if (!process.env.PIKKU_DIAGNOSTICS_FILE) return
    this.loggedErrors.push({
      severity: 'error',
      code: LOGGED_ERROR_CODE as ErrorCode,
      message:
        message instanceof Error
          ? message.message
          : this.normalizeMessage(message),
    })
    this.persistDiagnostics()
  }

  hasCriticalErrors(): boolean {
    return this.trackedDiagnostics().some((d) => d.severity === 'critical')
  }

  /**
   * True if any tracked diagnostic matches a severity configured to fail the
   * build (default: critical only).
   */
  hasBlockingDiagnostics(): boolean {
    return this.trackedDiagnostics().some((d) => this.failOn.has(d.severity))
  }

  /** Distinct severities among tracked diagnostics that would fail the build. */
  blockingSeverities(): DiagnosticSeverity[] {
    const tracked = this.trackedDiagnostics()
    return [...this.failOn].filter((s) => tracked.some((d) => d.severity === s))
  }

  logLogo() {
    if (this.silent || this.outputMode === 'json') return
    // oxlint-disable-next-line node/no-process-env -- read at a spot with no VariablesService in reach; follow-up to thread one through
    if (process.env.PIKKU_NO_LOGO) return
    console.error(`\n${logo}\n`)
  }
}
