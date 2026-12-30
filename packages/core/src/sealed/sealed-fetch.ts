import { getErrorResponse } from '../errors/error-handler.js'
import { base64ToBytes, bytesToBase64 } from '../utils/base64.js'

/** A request the connector wants made. `body` is in base64. */
type Wanted = {
  id: string
  method: string
  url: string
  headers: [string, string][]
  body?: string
}
/** What came of one. Without a `status` it could not be made. */
type Given = {
  id: string
  status?: number
  headers?: [string, string][]
  body?: string
}
/** What a call says back: requests to make first, or how it ended. */
export type SealedAnswer =
  { wants: Wanted[] } | { done: unknown } | { failed: 'input' | 'other' }

export type SealedCall = {
  id: string
  action: string
  input: Record<string, unknown>
  settings: Record<string, string>
  /** Stands for the key. Whoever makes the request puts the real one in its place. */
  key?: string
}

type Running = {
  wants: Wanted[]
  waiting: Map<
    string,
    { resolve(response: Response): void; reject(error: Error): void }
  >
  result?: SealedAnswer
  wake: () => void
  forget?: ReturnType<typeof setTimeout>
}

/**
 * Which call the running code belongs to: a `new AsyncLocalStorage()`. Handed
 * in, because core imports nothing only some runtimes have.
 */
export interface SealedContext {
  run<Result>(call: object, callback: () => Result): Result
  getStore(): object | undefined
}

/** Thrown for input the action does not take. */
export class SealedInputError extends Error {}

/** An addon says no with the errors it would use in an app: bad request, not found, conflict, unprocessable. */
const REFUSED_STATUS = [400, 404, 409, 422]
const isRefusal = (error: unknown): boolean =>
  error instanceof SealedInputError ||
  (error instanceof Error &&
    REFUSED_STATUS.includes(getErrorResponse(error)?.status ?? 500))

/** Whoever asked has given up long before, also when a model took its time. */
const FORGET_AFTER_MS = 900_000
const BODILESS_STATUS = [204, 205, 304]

const calls = new Map<string, Running>()
const sealedFetch = async (
  running: Running | undefined,
  input: string | URL | Request,
  init?: RequestInit
): Promise<Response> => {
  if (!running) throw new Error('A request can only be made during a call.')
  const request = new Request(input, init)
  const id = crypto.randomUUID()
  const body = new Uint8Array(await request.arrayBuffer())
  return new Promise((resolve, reject) => {
    running.waiting.set(id, { resolve, reject })
    running.wants.push({
      id,
      method: request.method,
      url: request.url,
      headers: [...request.headers],
      ...(body.length > 0 && { body: bytesToBase64(body) }),
    })
    running.wake()
  })
}

const next = async (id: string, running: Running): Promise<SealedAnswer> => {
  while (!running.result && running.wants.length === 0) {
    await new Promise<void>((wake) => {
      running.wake = wake
    })
  }
  // Lets requests made side by side go out together.
  await new Promise((resolve) => setTimeout(resolve, 0))
  if (!running.result) return { wants: running.wants.splice(0) }
  calls.delete(id)
  // The timer would hold on to what the call was given, its key too.
  clearTimeout(running.forget)
  return running.result
}

const settle = (running: Running, answers: Given[]) => {
  for (const { id, status, headers, body } of answers) {
    const waiting = running.waiting.get(id)
    running.waiting.delete(id)
    if (status === undefined) {
      waiting?.reject(new TypeError('fetch failed'))
      continue
    }
    waiting?.resolve(
      new Response(
        BODILESS_STATUS.includes(status)
          ? null
          : new Uint8Array(base64ToBytes(body ?? '')),
        { status, headers }
      )
    )
  }
}

/**
 * A module for code that has no network. Its `fetch` hands each request to
 * whoever called it, and goes on once they give back the answer:
 *
 * - `POST /call` starts a {@link SealedCall}.
 * - `POST /answers` gives back `{ id, answers }`.
 *
 * Both say a {@link SealedAnswer}.
 */
export const serveSealed = (
  run: (call: SealedCall) => Promise<unknown>,
  current: SealedContext
): { fetch(request: Request): Promise<Response> } => {
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) =>
    sealedFetch(
      current.getStore() as Running | undefined,
      input,
      init
    )) as typeof fetch

  const start = (call: SealedCall) => {
    const running: Running = {
      wants: [],
      waiting: new Map(),
      wake: () => {},
    }
    calls.set(call.id, running)
    running.forget = setTimeout(() => calls.delete(call.id), FORGET_AFTER_MS)
    const finish = (result: SealedAnswer) => {
      running.result = result
      running.wake()
    }
    current
      .run(running, async () => run(call))
      .then(
        (value) => finish({ done: value ?? null }),
        (error) =>
          finish({
            failed: isRefusal(error) ? 'input' : 'other',
          })
      )
    return next(call.id, running)
  }

  return {
    fetch: async (request) => {
      const { pathname } = new URL(request.url)
      if (pathname === '/call') {
        return Response.json(await start((await request.json()) as SealedCall))
      }
      const { id, answers } = (await request.json()) as {
        id: string
        answers: Given[]
      }
      const running = calls.get(id)
      if (!running) throw new Error('This call is not known here.')
      settle(running, answers)
      return Response.json(await next(id, running))
    },
  }
}
