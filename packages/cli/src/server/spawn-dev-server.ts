import { spawn, type ChildProcess } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { connect, createServer } from 'node:net'

import { SERVER_READY_MARKER } from './server-ready.js'
import {
  currentCliInvocation,
  type CliInvocation,
} from '../utils/cli-invocation.js'

/**
 * Rejects if anything is already listening on `port`.
 *
 * A readiness check cannot tell "my server" from "someone else's": both answer
 * on the same address once spawned, so a stale server left on the target port
 * silently absorbs a whole run and reports failures that belong to code nobody
 * is looking at. A TCP-level check before spawning is the only point at which
 * the two are distinguishable.
 */
export const assertPortFree = (
  port: number,
  host = '127.0.0.1',
  timeoutMs = 1000
): Promise<void> =>
  new Promise((resolve, reject) => {
    const socket = connect({ port, host })

    const settle = (error?: Error) => {
      socket.removeAllListeners()
      socket.destroy()
      error ? reject(error) : resolve()
    }

    socket.setTimeout(timeoutMs)
    socket.on('connect', () =>
      settle(
        new Error(
          `Port ${port} is already in use — something is already listening on ${host}:${port}. ` +
            `Stop it, or point this environment's apiUrl at a free port.`
        )
      )
    )
    // Nothing listening, or unreachable: either way this process is free to bind.
    socket.on('error', () => settle())
    socket.on('timeout', () => settle())
  })

/** A port nothing listens on, handed out by the OS. */
export const findFreePort = (host = '127.0.0.1'): Promise<number> =>
  new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, host, () => {
      const address = server.address()
      server.close(() =>
        typeof address === 'object' && address
          ? resolve(address.port)
          : reject(new Error('The OS did not hand out a port'))
      )
    })
  })

/**
 * The port a spawned server takes: `port` when it is free; when it is taken, a
 * free one, unless the caller named `port` explicitly (`fixed`), which keeps
 * the clear error of {@link assertPortFree}.
 *
 * A configured environment's port (`ci` on 4020, say) is a default, not a
 * contract: the run spawns its own server and points itself at it, so a busy
 * port, or a second run on the same machine, need not stop it.
 */
export const pickSpawnPort = async ({
  port,
  host = '127.0.0.1',
  fixed = false,
}: {
  port: number
  host?: string
  fixed?: boolean
}): Promise<number> => {
  try {
    await assertPortFree(port, host)
    return port
  } catch (error) {
    if (fixed) throw error
    return findFreePort(host)
  }
}

export interface ReadyBarrier {
  /** Feed a chunk of the child's output. */
  observe: (text: string) => void
  /** Record that the child exited, so the wait fails fast instead of timing out. */
  markExited: (code: number | null) => void
  wait: (options?: { timeoutMs?: number; pollMs?: number }) => Promise<void>
}

/**
 * Watches a spawned server's output for the ready marker. Separated from the
 * spawn so the three outcomes that matter — ready, the child died, nothing
 * happened for long enough — are testable without a real process.
 */
export const createReadyBarrier = (label: string): ReadyBarrier => {
  let ready = false
  let exit: { code: number | null } | undefined
  // Stdout arrives in arbitrary chunks, so the marker can straddle two of them.
  // Keep just enough of the tail to rejoin a split marker.
  let tail = ''

  return {
    observe: (text: string) => {
      if (ready) return
      const window = tail + text
      if (window.includes(SERVER_READY_MARKER)) {
        ready = true
        tail = ''
        return
      }
      tail = window.slice(-SERVER_READY_MARKER.length)
    },
    markExited: (code: number | null) => {
      exit = { code }
    },
    wait: async ({ timeoutMs = 120_000, pollMs = 100 } = {}) => {
      const deadline = Date.now() + timeoutMs
      while (Date.now() < deadline) {
        if (ready) return
        if (exit) {
          throw new Error(
            `${label} exited with code ${exit.code} before it was ready`
          )
        }
        await new Promise((r) => setTimeout(r, pollMs))
      }
      throw new Error(
        `${label} did not report ready within ${timeoutMs / 1000} seconds`
      )
    },
  }
}

/**
 * Names a file that each spawned server's process group is appended to. The
 * server runs in a group of its own, so a parent that has to be certain it is
 * gone (`scenario mutate`) cannot reach it through the process that started it.
 */
export const SERVER_PID_FILE_ENV = 'PIKKU_SERVER_PID_FILE'

export interface SpawnedServer {
  /** Kills the whole process group, so the server's own children go with it. */
  stop: () => void
  /** The same, with the signal to send. */
  kill: (signal: NodeJS.Signals) => void
  /** Kill this process group, start the same command and wait until ready. */
  restart: () => Promise<void>
  /** Resolves on the ready marker; rejects if the server dies or never reports. */
  waitUntilReady: (options?: { timeoutMs?: number }) => Promise<void>
}

export interface SpawnDevServerOptions {
  cwd: string
  port: number
  hostname?: string
  coverage?: boolean
  /** Serve only this backend; needed when the project declares several. */
  backend?: string
  /**
   * Start the project's frontend dev servers too. Off passes `--no-frontends`:
   * a run that drives only the API has no use for them, and a frontend whose
   * fixed port is taken would stop the whole server.
   */
  frontends?: boolean
  /**
   * Platform services modules (package or path), handed to `pikku dev` as
   * repeated `--platform-services`, in order. Dev resolves, validates and
   * refuses them; nothing is checked here.
   */
  platformServices?: readonly string[]
  /** Passed through as `--test`, which sets PIKKU_TEST_RUN for isTestRun(). */
  test?: boolean
  env?: NodeJS.ProcessEnv
  /** Where the server's own output goes. Defaults to this process's streams. */
  onOutput?: (text: string) => void
  /** The pikku CLI to start. Defaults to this one. */
  cli?: CliInvocation
}

/**
 * Start `pikku dev` as its own process group and stream its output under a
 * `[server]` prefix. Does not wait — call `waitUntilReady`.
 */
export const spawnDevServer = async (
  options: SpawnDevServerOptions
): Promise<SpawnedServer> => {
  let server = await spawnOnce(options)
  let restarting = false
  return {
    stop: () => server.kill('SIGTERM'),
    kill: (signal) => server.kill(signal),
    waitUntilReady: (opts) => server.waitUntilReady(opts),
    async restart() {
      if (restarting) throw new Error('Server restart already in progress')
      restarting = true
      try {
        server.kill('SIGKILL')
        await server.exited
        server = await spawnOnce(options)
        await server.waitUntilReady()
      } finally {
        restarting = false
      }
    },
  }
}

const spawnOnce = async (options: SpawnDevServerOptions) => {
  const {
    cwd,
    port,
    hostname = '127.0.0.1',
    coverage,
    backend,
    frontends = true,
    platformServices = [],
    test = true,
    env,
    onOutput = (text) => process.stdout.write(text),
    cli = currentCliInvocation(),
  } = options

  await assertPortFree(port, hostname)

  const args = [...cli.args, 'dev', '--port', String(port)]
  if (backend) args.push('--backend', backend)
  if (!frontends) args.push('--no-frontends')
  if (coverage) args.push('--coverage')
  for (const module of platformServices) {
    args.push('--platform-services', module)
  }
  if (test) args.push('--test')

  const child: ChildProcess = spawn(cli.command, args, {
    cwd,
    // eslint-disable-next-line node/no-process-env -- the process environment is handed on as-is (child process or injectable env default)
    env: { ...process.env, ...env },
    stdio: 'pipe',
    detached: true,
  })
  const barrier = createReadyBarrier('Server')

  const forward = (chunk: Buffer) => {
    const text = chunk.toString()
    barrier.observe(text)
    onOutput(
      text
        .split('\n')
        .map((line) => (line ? `[server] ${line}` : line))
        .join('\n')
    )
  }
  child.stdout?.on('data', forward)
  child.stderr?.on('data', forward)
  const exited = new Promise<void>((resolve) => {
    child.once('exit', (code) => {
      barrier.markExited(code)
      resolve()
    })
    // A server that cannot start emits this and no `exit`.
    child.once('error', (error) => {
      onOutput(`[server] failed to start: ${error.message}\n`)
      barrier.markExited(null)
      resolve()
    })
  })

  const kill = (signal: NodeJS.Signals) => {
    child.stdout?.destroy()
    child.stderr?.destroy()
    if (child.pid) {
      try {
        process.kill(-child.pid, signal)
      } catch {
        // Process group may already be gone
      }
    }
  }

  // eslint-disable-next-line node/no-process-env -- the process environment is handed on as-is (child process or injectable env default)
  const pidFile = { ...process.env, ...env }[SERVER_PID_FILE_ENV]
  if (pidFile && child.pid) {
    try {
      appendFileSync(pidFile, `${child.pid}\n`)
    } catch (error) {
      // Nobody has been handed `stop` yet, so nobody else can end this server.
      kill('SIGKILL')
      throw error
    }
  }

  return {
    waitUntilReady: barrier.wait,
    kill,
    exited,
  }
}
