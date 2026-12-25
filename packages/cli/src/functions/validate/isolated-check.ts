import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import type {
  CheckData,
  CheckFinding,
  CheckReport,
  PikkuCheck,
} from '@pikku/core/check'
import { captureFindings } from '../../checks/run-check.js'
import { isCompiled } from '../../utils/cli-invocation.js'

type Request =
  | { action: 'load' }
  | { action: 'applies' | 'run'; dir: string; data: CheckData }
export type CheckRequest = { path: string; name: string; request: Request }
type Result = {
  kind: 'done'
  title?: string
  scope?: PikkuCheck['scope']
  applies?: boolean
}
export type CheckResponse =
  | Result
  | { kind: 'finding'; finding: CheckFinding }
  | { kind: 'failed'; message: string }

export type IsolatedCheck = Pick<PikkuCheck, 'title' | 'scope'> & {
  applies?: (dir: string, data: CheckData) => Promise<boolean>
  run: (dir: string, data: CheckData) => Promise<CheckFinding[]>
}

/** The deadline must run outside the process that imports and executes project code. */
export const isolatedCheck = async (
  path: string,
  name: string,
  timeoutMs: number
): Promise<IsolatedCheck> => {
  const invoke = (request: Request, report?: CheckReport) =>
    new Promise<Result>((resolve, reject) => {
      const args = isCompiled(import.meta.url)
        ? ['--pikku-check-child']
        : [
            ...(process.versions.bun ? [] : process.execArgv),
            fileURLToPath(
              new URL(
                import.meta.url.endsWith('.ts')
                  ? './check-child.ts'
                  : './check-child.js',
                import.meta.url
              )
            ),
          ]
      const child = spawn(process.execPath, args, {
        stdio: ['ignore', process.stderr, 'inherit', 'ipc'],
      })
      let result: Result | undefined
      let error: Error | undefined
      const stop = (failure?: Error) => {
        clearTimeout(timer)
        error = failure
        child.kill('SIGKILL')
      }
      const timer = setTimeout(
        () => stop(new Error(`it took more than ${timeoutMs / 1000}s`)),
        timeoutMs
      )
      child.on('error', (reason) => {
        clearTimeout(timer)
        reject(reason)
      })
      child.on('message', (message: CheckResponse) => {
        if (error || result) return
        if (message.kind === 'finding') {
          const { id, severity, ...problem } = message.finding
          report?.[severity](id, problem)
        } else if (message.kind === 'failed') stop(new Error(message.message))
        else {
          result = message
          stop()
        }
      })
      child.once('exit', () => {
        clearTimeout(timer)
        if (result) resolve(result)
        else reject(error ?? new Error('The check exited before finishing'))
      })
      child.send({ path, name, request } satisfies CheckRequest)
    })
  const { title, scope, applies } = await invoke({ action: 'load' })
  return {
    title: title!,
    scope,
    applies: applies
      ? async (dir, data) =>
          (await invoke({ action: 'applies', dir, data })).applies!
      : undefined,
    run: (dir, data) =>
      captureFindings(title!, async (report) => {
        await invoke({ action: 'run', dir, data }, report)
      }),
  }
}
