/**
 * The processes `scenario mutate` starts. A mutant can loop forever, which
 * leaves a server that ignores SIGTERM because its event loop never turns, so
 * everything here ends in a SIGKILL of a whole process group.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { SERVER_PID_FILE_ENV } from '../../server/spawn-dev-server.js'
import { createReportCollector } from './scenario-mutate-core.js'

const MAX_OUTPUT = 512 * 1024
/** How long a server has to stop by itself once its scenario run has ended. */
const SERVER_STOP_MS = 10_000
/** How long output may trail a child's exit, when something else holds its pipe. */
const OUTPUT_DRAIN_MS = 2_000

const posix = process.platform !== 'win32'

const signalGroup = (pid: number, signal: NodeJS.Signals | 0): boolean => {
  try {
    process.kill(posix ? -pid : pid, signal)
    return true
  } catch {
    return false
  }
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))

const waitForGroupExit = async (pid: number, timeoutMs: number) => {
  const deadline = Date.now() + timeoutMs
  while (signalGroup(pid, 0)) {
    if (Date.now() >= deadline) return false
    await sleep(50)
  }
  return true
}

export interface ProcessRun {
  code: number | null
  /** The last part of the output, for diagnostics. */
  output: string
  /** The lines a verdict is read from, wherever in the output they were. */
  report: string
  timedOut: boolean
}

export const createProcesses = () => {
  const live = new Set<ChildProcess>()
  const dir = mkdtempSync(join(tmpdir(), 'pikku-mutate-'))
  let runs = 0

  const serverGroups = (pidFile: string): number[] => {
    try {
      return readFileSync(pidFile, 'utf8')
        .split('\n')
        .map(Number)
        .filter(Boolean)
    } catch {
      return []
    }
  }
  const pidFiles = new Set<string>()

  const killChild = (child: ChildProcess) => {
    if (child.pid) signalGroup(child.pid, 'SIGKILL')
  }

  return {
    /**
     * Run a command in its own process group and wait for it, and for any
     * server it started, to be gone.
     */
    async run(
      command: string,
      args: string[],
      {
        cwd,
        env,
        timeoutMs,
      }: { cwd: string; env?: Record<string, string>; timeoutMs: number }
    ): Promise<ProcessRun> {
      const pidFile = join(dir, `servers-${runs++}`)
      pidFiles.add(pidFile)
      const child = spawn(command, args, {
        cwd,
        env: {
          // eslint-disable-next-line node/no-process-env -- the process environment is handed on as-is (child process or injectable env default)
          ...process.env,
          ...env,
          PIKKU_NO_LOGO: '1',
          [SERVER_PID_FILE_ENV]: pidFile,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: posix,
      })
      live.add(child)
      let output = ''
      const report = createReportCollector()
      const append = (chunk: string) => {
        output = (output + chunk).slice(-MAX_OUTPUT)
        report.push(chunk)
      }
      child.stdout.setEncoding('utf8').on('data', append)
      child.stderr.setEncoding('utf8').on('data', append)

      let timedOut = false
      const timer = setTimeout(() => {
        timedOut = true
        killChild(child)
      }, timeoutMs)
      const code = await new Promise<number | null>((done) => {
        child.once('error', (error) => {
          output += String(error)
          done(1)
        })
        child.once('exit', (status) => {
          const drain = setTimeout(() => done(status), OUTPUT_DRAIN_MS)
          child.once('close', () => {
            clearTimeout(drain)
            done(status)
          })
        })
      })
      clearTimeout(timer)
      live.delete(child)
      child.stdout.destroy()
      child.stderr.destroy()
      // Whatever the child left in its own group goes with it.
      killChild(child)

      for (const pid of serverGroups(pidFile)) {
        if (!timedOut && (await waitForGroupExit(pid, SERVER_STOP_MS))) continue
        signalGroup(pid, 'SIGKILL')
        await waitForGroupExit(pid, SERVER_STOP_MS)
      }
      pidFiles.delete(pidFile)
      return { code, output, report: report.text(), timedOut }
    },

    /** Kill everything still running. Synchronous, for a signal handler. */
    killAll(): void {
      // The runs first, so that none of them can start another server.
      for (const child of live) killChild(child)
      for (const pidFile of pidFiles)
        for (const pid of serverGroups(pidFile)) signalGroup(pid, 'SIGKILL')
      live.clear()
      pidFiles.clear()
    },

    dispose(): void {
      rmSync(dir, { recursive: true, force: true })
    },
  }
}
