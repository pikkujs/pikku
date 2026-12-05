import { spawn } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { HarnessInfraError } from '../engine/finding.js'
import { stopGroup, trackGroup, untrackGroup } from '../engine/process-group.js'
import { redact } from '../engine/redact.js'
import { DEFAULT_PI_TOOLS, piEnv, sessionFiles } from './pi-agent.js'
import { dialogRefusal, lfLines, rpcCommand, type PiImage } from './rpc.js'

export type PiSessionOptions = {
  /** Where Pi runs. */
  worktree: string
  nodePath: string
  piCli: string
  /** Where session files are kept. */
  sessionDir: string
  /** The conversation: the same id in the same directory resumes it. */
  sessionId: string
  /** A session file or id to start from when `sessionId` has no session yet. The source stays as it is. */
  forkFrom?: string
  provider: string
  model: string
  systemPrompt?: string
  skills?: string[]
  /** Pi's `--tools`. Defaults to `DEFAULT_PI_TOOLS`. */
  tools?: string
  /** Trusts the project's own settings, extensions and MCP servers. Default false. */
  approve?: boolean
  extraArgs?: string[]
  allowEnv?: string[]
  env?: Record<string, string>
  /** Every event and response line Pi prints. */
  onLine?: (line: string) => void
  /** After closing or SIGTERM, how long before the group gets SIGKILL. Default 10 s. */
  killGraceMs?: number
}

/** `started` began a run, `queued` joined the running one, `handled` was consumed by an extension. */
export type PiDisposition = 'started' | 'queued' | 'handled'

/**
 * A conversation with Pi that stays open: Pi's RPC mode. A dialog an extension raises is cancelled.
 */
export type PiSession = {
  sessionId: string
  /** Sends a message. While Pi is working it steers the run, or with `followUp` waits for it to end. */
  send: (
    message: string,
    options?: { images?: PiImage[]; behavior?: 'steer' | 'followUp' }
  ) => Promise<PiDisposition>
  /** Resolves once Pi has nothing left to do. */
  settled: () => Promise<void>
  /** Stops the current run; the conversation stays open. */
  abort: () => Promise<void>
  /** Ends Pi and everything it started. */
  close: () => Promise<void>
  /** Resolves when Pi has exited, however it did. */
  exited: Promise<{ code: number | null; stderr: string }>
}

type Waiting = {
  done: (data: unknown) => void
  fail: (error: Error) => void
}

export const piSession = async (
  options: PiSessionOptions
): Promise<PiSession> => {
  const { worktree, sessionDir, sessionId } = options
  const graceMs = options.killGraceMs ?? 10_000
  await mkdir(sessionDir, { recursive: true })
  const fork =
    options.forkFrom &&
    !(await sessionFiles(sessionDir, sessionId, worktree)).length
      ? ['--fork', options.forkFrom]
      : []
  const child = spawn(
    options.nodePath,
    [
      options.piCli,
      '--mode',
      'rpc',
      options.approve ? '--approve' : '--no-approve',
      ...fork,
      '--session-id',
      sessionId,
      '--session-dir',
      sessionDir,
      '--provider',
      options.provider,
      '--model',
      options.model,
      '--tools',
      options.tools ?? DEFAULT_PI_TOOLS,
      ...(options.skills
        ? ['--no-skills', ...options.skills.flatMap((s) => ['--skill', s])]
        : []),
      ...(options.systemPrompt
        ? ['--append-system-prompt', options.systemPrompt]
        : []),
      ...(options.extraArgs ?? []),
    ],
    {
      cwd: worktree,
      env: piEnv(options.allowEnv ?? [], options.env ?? {}),
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: true,
    }
  )
  const pid = child.pid
  if (pid !== undefined) trackGroup(pid)

  const waiting = new Map<string, Waiting>()
  let idle: (() => void)[] = []
  let busy = false
  let stderr = ''
  let ended: Error | undefined
  let count = 0

  const settle = () => {
    busy = false
    for (const done of idle.splice(0)) done()
  }
  lfLines(child.stdout!, (line) => {
    try {
      options.onLine?.(line)
    } catch {
      // the host's display; the conversation goes on without it
    }
    let event: Record<string, any>
    try {
      event = JSON.parse(line)
    } catch {
      return
    }
    const refusal = event && dialogRefusal(event)
    if (refusal) child.stdin!.write(refusal)
    else if (event?.type === 'response') {
      const asked = waiting.get(event.id)
      if (!asked) return
      waiting.delete(event.id)
      if (!event.success)
        asked.fail(new Error(redact(String(event.error ?? 'Pi refused it'))))
      else {
        if (event.data?.disposition === 'started') busy = true
        asked.done(event.data)
      }
    } else if (event?.type === 'agent_start') busy = true
    else if (event?.type === 'agent_settled') settle()
  })
  child.stderr!.on('data', (chunk: Buffer) => {
    stderr = (stderr + chunk.toString('utf8')).slice(-20_000)
  })
  // a Pi that has gone breaks the pipe; its exit is what reports it
  child.stdin!.on('error', () => {})

  const exited = new Promise<{ code: number | null; stderr: string }>(
    (done) => {
      const finish = (code: number | null, why: string) => {
        if (ended) return
        ended = new HarnessInfraError('exit-code', why)
        for (const asked of waiting.values()) asked.fail(ended)
        waiting.clear()
        settle()
        done({ code, stderr: redact(stderr) })
      }
      child.once('error', (error) =>
        finish(null, `Pi could not start: ${redact(error.message)}`)
      )
      child.once('exit', (code) => {
        void (async () => {
          if (pid !== undefined) {
            await stopGroup(pid, graceMs)
            untrackGroup(pid)
          }
          finish(code, `Pi exited (${code}): ${redact(stderr.slice(-300))}`)
        })()
      })
    }
  )

  const command = (body: Record<string, unknown>) =>
    new Promise<any>((done, fail) => {
      if (ended) return fail(ended)
      const id = `c${++count}`
      waiting.set(id, { done, fail })
      child.stdin!.write(rpcCommand({ id, ...body }))
    })

  return {
    sessionId,
    send: async (message, { images, behavior = 'steer' } = {}) => {
      const data = await command({
        type: 'prompt',
        message,
        streamingBehavior: behavior,
        ...(images?.length ? { images } : {}),
      })
      return data?.disposition ?? 'started'
    },
    settled: () =>
      busy ? new Promise<void>((done) => idle.push(done)) : Promise.resolve(),
    abort: async () => {
      await command({ type: 'abort' })
    },
    close: async () => {
      child.stdin!.end()
      const timer = setTimeout(() => {
        if (pid !== undefined) void stopGroup(pid, graceMs)
      }, graceMs)
      await exited
      clearTimeout(timer)
    },
    exited,
  }
}
