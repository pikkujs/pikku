import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export type CliInvocation = { command: string; args: string[] }

/** How to run a JavaScript file with the runtime this CLI is running on. */
export type RuntimeInvocation = CliInvocation & { env: Record<string, string> }

export const isCompiled = (moduleUrl: string): boolean =>
  moduleUrl.includes('$bunfs') || moduleUrl.includes('~BUN')

/**
 * How to start this same CLI again. A `bun build --compile` binary embeds its
 * script under a virtual `$bunfs` (`B:/~BUN` on Windows) root, and its
 * `execPath` is the pikku binary itself, so it is started directly. Otherwise
 * the runtime runs the CLI's own bin, resolved relative to this module.
 */
export const resolveCliInvocation = ({
  execPath,
  execArgv,
  moduleUrl,
  argv1,
  exists,
}: {
  execPath: string
  execArgv: string[]
  moduleUrl: string
  argv1: string | undefined
  exists: (path: string) => boolean
}): CliInvocation => {
  if (isCompiled(moduleUrl)) {
    return { command: execPath, args: [] }
  }
  const bin = fileURLToPath(new URL('../../bin/pikku.js', moduleUrl))
  const script = exists(bin) ? bin : argv1
  return { command: execPath, args: script ? [...execArgv, script] : [] }
}

export const currentCliInvocation = (): CliInvocation =>
  resolveCliInvocation({
    execPath: process.execPath,
    execArgv: process.execArgv,
    moduleUrl: import.meta.url,
    argv1: process.argv[1],
    exists: existsSync,
  })

/**
 * A compiled `pikku` is its own runtime: it runs a script, as bun, for a child
 * started with `BUN_BE_BUN=1`. Only that child may get the variable, since a
 * pikku child that inherits it starts as bun instead of as pikku.
 */
export const resolveRuntimeInvocation = ({
  execPath,
  execArgv,
  moduleUrl,
}: {
  execPath: string
  execArgv: string[]
  moduleUrl: string
}): RuntimeInvocation =>
  isCompiled(moduleUrl)
    ? { command: execPath, args: [], env: { BUN_BE_BUN: '1' } }
    : { command: execPath, args: [...execArgv], env: {} }

export const currentRuntimeInvocation = (): RuntimeInvocation =>
  resolveRuntimeInvocation({
    execPath: process.execPath,
    execArgv: process.execArgv,
    moduleUrl: import.meta.url,
  })
