#!/usr/bin/env node
process.removeAllListeners('warning')
process.on('warning', (w) => {
  if (w.name === 'ExperimentalWarning' && w.message.includes('SQLite')) return
  process.stderr.write(`${w.name}: ${w.message}\n`)
})
import { spawn } from 'node:child_process'
import {
  accessSync,
  closeSync,
  constants,
  existsSync,
  openSync,
  readFileSync,
  readSync,
  statSync,
} from 'fs'
import { CLIError, formatCLIError, wantsStackTrace } from '@pikku/core/cli'
import { fileURLToPath, pathToFileURL } from 'url'
import { delimiter, dirname, join, resolve } from 'path'
import {
  decideRuntime,
  bunMissingMessage,
  RUNTIME_REEXEC_ENV,
} from '../src/utils/runtime-check.js'
import { usesEnvFiles } from '../src/utils/uses-env-files.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)

/**
 * Load `.env` from the working directory into process.env, so `pikku dev`,
 * `pikku db migrate` and friends see the secrets a project keeps there —
 * LocalSecretService reads process.env and nothing else, so without this the
 * first sign-up fails with "Requested secret not found".
 *
 * Cannot be left to the package manager: the CLI has a node shebang, so `bunx
 * pikku dev` execs node and bun's own .env injection never reaches the process.
 * Existing variables win — a real env var must always beat a checked-out file.
 *
 * `process.loadEnvFile` is node-only, and the shebang is not a guarantee: under
 * `bunx --bun pikku …` (which projects use so the CLI gets bun's `node:sqlite`)
 * the process is bun and that method does not exist. Parse the file ourselves in
 * that case rather than losing every secret in it.
 *
 * Not for a host that keeps every value itself (`PIKKU_ENV_FILE=0`).
 */
function loadEnvFile(): void {
  if (!usesEnvFiles()) return
  const envPath = join(process.cwd(), '.env')
  if (!existsSync(envPath)) return
  try {
    if (typeof process.loadEnvFile === 'function') {
      process.loadEnvFile(envPath)
      return
    }
    for (const line of readFileSync(envPath, 'utf-8').split('\n')) {
      const match =
        /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line)
      if (!match) continue
      const value = match[2].trim().replace(/^(['"])(.*)\1$/s, '$2')
      process.env[match[1]] ??= value
    }
  } catch (error: any) {
    process.stderr.write(`  Could not read .env: ${error.message}\n`)
  }
}

async function checkForUpdate(): Promise<void> {
  if (process.env.CI || !process.stderr.isTTY) return
  try {
    const { version: current } = JSON.parse(
      readFileSync(join(__dirname, '../package.json'), 'utf-8')
    )
    const res = await fetch('https://registry.npmjs.org/@pikku/cli/latest', {
      signal: AbortSignal.timeout(3000),
    })
    if (!res.ok) return
    const { version: latest } = (await res.json()) as { version: string }
    if (latest !== current) {
      process.stderr.write(
        `\n  Update available  ${current} → ${latest}\n  brew upgrade pikku  or  npm install -g @pikku/cli\n\n`
      )
    }
  } catch {
    // never block the CLI for a network check
  }
}

/**
 * The one place every failure ends up, however it got out.
 *
 * `formatCLIError` decides what is printed: an error raised deliberately shows
 * its message alone, anything unexpected keeps its stack, and `--verbose` /
 * `PIKKU_DEBUG` shows the stack either way. Nothing here strips frames — a
 * `TypeError` with no frames is a bug nobody can diagnose.
 */
const reportFatal = (error: unknown): void => {
  // The runner already printed this one and only threw it to carry the exit
  // code out; printing it again is the doubled error users kept reporting.
  if (error instanceof CLIError) process.exit(error.exitCode)
  // stderr is asynchronous when it is a pipe, so `process.exit` on the next
  // line can kill the process before the bytes leave — truncating the one
  // diagnostic this function exists to print, exactly when it is redirected
  // into a log. The exit runs from the write callback instead, with `exitCode`
  // set first so a stream that is already gone (callback never fires) still
  // ends the process with the right code once the loop drains.
  process.exitCode = 1
  process.stderr.write(
    `${formatCLIError(error, { verbose: wantsStackTrace(process.argv.slice(2)) })}\n`,
    () => process.exit(1)
  )
}

/**
 * Without these, anything thrown outside the await below — a listener, a
 * floating promise in a watcher, a timer — reaches node's default handler and
 * prints an unformatted dump. Installed before the CLI is imported so a failure
 * during module evaluation is caught too.
 */
process.on('uncaughtException', reportFatal)
process.on('unhandledRejection', reportFatal)

const findBun = (): string | undefined =>
  (process.env.PATH ?? '')
    .split(delimiter)
    .map((dir) => resolve(dir, 'bun'))
    .find((path) => {
      try {
        accessSync(path, constants.X_OK)
        return statSync(path).isFile()
      } catch {
        return false
      }
    })

/**
 * A binary, or a script that names its interpreter. A shell can start any other
 * script, but the OS cannot, and Node 24 aborts when `execve` fails.
 */
const isDirectlyExecutable = (path: string): boolean => {
  const head = Buffer.alloc(16)
  const file = openSync(path, 'r')
  try {
    const length = readSync(file, head, 0, head.length, 0)
    const start = head.subarray(0, length)
    return start.includes(0) || start.toString('latin1').startsWith('#!')
  } finally {
    closeSync(file)
  }
}

/**
 * Run this same entry under bun, as the whole of this process: its stdio, its
 * exit code, and the signals sent to it. Resolves only if bun is not there.
 */
const reexecUnderBun = (): Promise<void> =>
  new Promise((resolveMissing) => {
    const args = [
      // Bun loads `.env` files before it runs anything.
      ...(usesEnvFiles() ? [] : ['--no-env-file']),
      __filename,
      ...process.argv.slice(2),
    ]
    const env = { ...process.env, [RUNTIME_REEXEC_ENV]: '1' }
    // Becoming bun keeps the pid, so whoever stops this process stops the CLI,
    // SIGKILL included. Windows cannot, and starts a child.
    const bun = findBun()
    if (bun && process.platform !== 'win32' && process.execve) {
      try {
        if (isDirectlyExecutable(bun)) {
          process.execve(bun, ['bun', ...args], env)
        }
      } catch {
        // The child below may still manage, or says what is wrong.
      }
    }
    const child = spawn('bun', args, { stdio: 'inherit', env })
    // Ctrl-C already reaches bun through the terminal's process group, so this
    // process only has to outlive it; a second SIGINT would read as "force quit".
    const forwarded = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const
    const forward = (signal: NodeJS.Signals) => {
      if (signal !== 'SIGINT') child.kill(signal)
    }
    for (const signal of forwarded) process.on(signal, forward)
    child.on('error', (error: NodeJS.ErrnoException) => {
      for (const signal of forwarded) process.off(signal, forward)
      if (error.code === 'ENOENT') return resolveMissing()
      reportFatal(error)
    })
    child.on('exit', (code, signal) => {
      for (const s of forwarded) process.off(s, forward)
      if (signal) process.kill(process.pid, signal)
      else process.exit(code ?? 1)
    })
  })

const runtime = decideRuntime({
  bunVersion: process.versions.bun,
  reexecuted: process.env[RUNTIME_REEXEC_ENV] === '1',
})
// Only this process is the re-executed one. A pikku started from here, such as a
// project script that runs `pikku all`, has to be free to hand over again.
delete process.env[RUNTIME_REEXEC_ENV]
if (runtime.action === 'refuse') {
  process.stderr.write(`${runtime.message}\n`, () => process.exit(1))
  await new Promise(() => {})
}
if (runtime.action === 'reexec-bun') {
  await reexecUnderBun()
  process.stderr.write(`${bunMissingMessage()}\n`, () => process.exit(1))
  await new Promise(() => {})
}

// Use the generated Pikku CLI
const pikkuCliPath = join(__dirname, '../.pikku/cli/pikku-cli.gen.js')

if (existsSync(pikkuCliPath)) {
  try {
    loadEnvFile()
    // Before the CLI is imported, since bun only takes a SQLite library before
    // the first database opens; after .env, which may name one.
    const { useSqliteLibrary } =
      await import('../src/functions/db/sqlite/sqlite-library.js')
    await useSqliteLibrary()
    const { PikkuCLI } = await import(pathToFileURL(pikkuCliPath).href)
    const updateCheck = checkForUpdate()
    await PikkuCLI(process.argv.slice(2))
    await updateCheck
    const { exitWhenFlushed } =
      await import('../src/utils/exit-when-flushed.js')
    exitWhenFlushed(Number(process.exitCode ?? 0))
  } catch (error: any) {
    reportFatal(error)
  }
} else {
  console.error('Pikku CLI not found. Run build.sh first.')
  process.exit(1)
}
