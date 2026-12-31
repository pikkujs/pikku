import { MAX_DELAY_MS } from './mock-endpoint.js'

/** What one frame (one iframe of the host page) sees: the scenario each function answers with, and how long it waits. */
export interface Situation {
  scenarios: Record<string, string>
  delays?: Record<string, number>
  /** `false`: answers are made up from the output schema alone, never shaped from a real answer, so every server gives the same. */
  samples?: boolean
}

export const FRAME_TTL_MS = 60 * 60 * 1000
const MAX_FRAMES = 500
export const FRAME_NAME = /^[A-Za-z0-9_.:-]{1,64}$/

/** The situation of `body`, or why it is not one. */
export const parseSituation = (
  body: unknown
): { situation: Situation } | { error: string } => {
  const record = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value)
  if (!record(body)) return { error: 'The body must be an object' }
  const { frame: _frame, scenarios = {}, delays, samples, ...rest } = body
  if (Object.keys(rest).length)
    return { error: `Unknown field ${Object.keys(rest)[0]}` }
  if (
    !record(scenarios) ||
    !Object.values(scenarios).every((s) => typeof s === 'string')
  )
    return { error: 'scenarios must map a function name to a scenario name' }
  if (delays !== undefined) {
    if (
      !record(delays) ||
      !Object.values(delays).every(
        (ms) =>
          Number.isInteger(ms) &&
          (ms as number) >= 0 &&
          (ms as number) <= MAX_DELAY_MS
      )
    )
      return {
        error: `delays must map a function name to whole milliseconds from 0 to ${MAX_DELAY_MS}`,
      }
  }
  if (samples !== undefined && typeof samples !== 'boolean')
    return { error: 'samples must be true or false' }
  return {
    situation: {
      scenarios: scenarios as Record<string, string>,
      ...(delays ? { delays: delays as Record<string, number> } : {}),
      ...(samples === undefined ? {} : { samples }),
    },
  }
}

export const MAX_SEEN = 200
/** A longer rpc name is not recorded. */
export const MAX_SEEN_NAME = 200

/** Situations and the rpc names each frame has called, by frame name, in memory. A frame not used for `ttlMs` is forgotten. */
export const createFrameStore = (
  ttlMs: number = FRAME_TTL_MS,
  now: () => number = Date.now
) => {
  const frames = new Map<
    string,
    { situation?: Situation; seen: string[]; usedAt: number }
  >()
  const purge = () => {
    for (const [name, frame] of frames)
      if (now() - frame.usedAt >= ttlMs) frames.delete(name)
  }
  const live = (name: string, touch: boolean) => {
    const frame = frames.get(name)
    if (!frame) return undefined
    if (now() - frame.usedAt >= ttlMs) {
      frames.delete(name)
      return undefined
    }
    if (touch) {
      frame.usedAt = now()
      // Map order is use order, so the oldest-used frame is always the first.
      frames.delete(name)
      frames.set(name, frame)
    }
    return frame
  }
  const entry = (name: string) => {
    let frame = live(name, true)
    if (!frame) {
      purge()
      frame = { seen: [], usedAt: now() }
      frames.set(name, frame)
      // Evicts the frame used longest ago.
      if (frames.size > MAX_FRAMES) frames.delete(frames.keys().next().value!)
    }
    return frame
  }
  return {
    /** Replaces the situation; the names the frame has called stay. */
    put(name: string, situation: Situation) {
      const frame = entry(name)
      frame.situation = situation
    },
    /** The situation of `name`; `touch` counts the read as use, which renews its expiry. */
    get(name: string, touch = false): Situation | undefined {
      return live(name, touch)?.situation
    },
    /** Notes that `name` called `rpc`: unique, in first-seen order, at most `MAX_SEEN`. */
    see(name: string, rpc: string) {
      const frame = entry(name)
      if (rpc.length > MAX_SEEN_NAME) return
      if (frame.seen.length < MAX_SEEN && !frame.seen.includes(rpc))
        frame.seen.push(rpc)
    },
    /** The rpc names `name` has called; undefined when the frame is unknown. */
    seen: (name: string): string[] | undefined => {
      const frame = live(name, false)
      return frame && [...frame.seen]
    },
    delete: (name: string) => frames.delete(name),
  }
}

export type FrameStore = ReturnType<typeof createFrameStore>
