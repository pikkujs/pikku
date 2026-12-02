import type { SerializedError } from '../../errors/serialized-error.js'
import {
  isCompensationStepName,
  STEP_IN_FLIGHT_STATES,
} from './workflow-constants.js'
import type { StepState, StepStatus } from './workflow.types.js'

/** One lifecycle transition of one step, in run order. */
export interface RunTimelineEvent {
  seq: number
  at: Date
  type: Extract<
    StepStatus,
    'pending' | 'scheduled' | 'running' | 'succeeded' | 'failed' | 'cancelled'
  >
  stepName: string
  compensating: boolean
  attemptCount: number
  fromStepName?: string
  result?: unknown
  error?: SerializedError
}

/** Every step transition in a run, ordered by time. */
export type RunTimeline = RunTimelineEvent[]

/** One stored step attempt, with the name of the step it belongs to. */
export type HistoryEntry = StepState & { stepName: string }

const LIFECYCLE_ORDER: Record<RunTimelineEvent['type'], number> = {
  pending: 0,
  scheduled: 1,
  running: 2,
  succeeded: 3,
  failed: 3,
  cancelled: 3,
}

/**
 * Flattens a run's step history into a {@link RunTimeline}: one event per
 * recorded transition, ordered by timestamp, then lifecycle order, then history
 * order, and numbered with `seq`.
 */
export function buildRunTimeline(history: HistoryEntry[]): RunTimeline {
  const raw: Array<Omit<RunTimelineEvent, 'seq'> & { order: number }> = []

  history.forEach((entry, order) => {
    const base = {
      stepName: entry.stepName,
      compensating:
        entry.compensating ?? isCompensationStepName(entry.stepName),
      attemptCount: entry.attemptCount,
      order,
    }
    raw.push({
      ...base,
      at: entry.createdAt,
      type: 'pending',
      fromStepName: entry.fromStepName,
    })
    if (entry.scheduledAt) {
      raw.push({ ...base, at: entry.scheduledAt, type: 'scheduled' })
    }
    if (entry.runningAt) {
      raw.push({ ...base, at: entry.runningAt, type: 'running' })
    }
    if (entry.status === 'succeeded') {
      raw.push({
        ...base,
        at: entry.succeededAt ?? entry.updatedAt,
        type: 'succeeded',
        result: entry.result,
      })
    } else if (entry.status === 'failed') {
      raw.push({
        ...base,
        at: entry.failedAt ?? entry.updatedAt,
        type: 'failed',
        error: entry.error,
      })
    } else if (entry.status === 'cancelled') {
      raw.push({
        ...base,
        at: entry.cancelledAt ?? entry.updatedAt,
        type: 'cancelled',
        error: entry.error,
      })
    }
  })

  raw.sort((a, b) => {
    const ta = a.at.getTime()
    const tb = b.at.getTime()
    if (ta !== tb) return ta - tb
    const la = LIFECYCLE_ORDER[a.type]
    const lb = LIFECYCLE_ORDER[b.type]
    if (la !== lb) return la - lb
    return a.order - b.order
  })

  return raw.map(({ order: _order, ...event }, seq) => ({ ...event, seq }))
}

/** A step as it stood at a point in a run's timeline. */
export interface ReconstructedStep {
  stepName: string
  compensating: boolean
  status: StepStatus
  attemptCount: number
  fromStepName?: string
  result?: unknown
  error?: SerializedError
}

/**
 * Where a reconstructed run stood: nothing started, a step in flight, a step failed, or nothing in flight.
 */
export type RunPhase = 'pending' | 'running' | 'failed' | 'idle'

/** A run's steps, results and path as of one point in its timeline. */
export interface ReconstructedRunState {
  /** seq of the last applied event, or -1 if the point precedes all events. */
  seq: number
  at?: Date
  steps: ReconstructedStep[]
  results: Record<string, unknown>
  path: string[]
  phase: RunPhase
}

/**
 * Replays a timeline up to a point, for stepping through a run after the fact.
 *
 * @param timeline - The run's timeline, from {@link buildRunTimeline}.
 * @param at - The last event to apply, by `seq`, or every event up to a time.
 * @returns The run as it stood at that point.
 */
export function reconstructStateAt(
  timeline: RunTimeline,
  at: number | Date
): ReconstructedRunState {
  const cutoff = (event: RunTimelineEvent): boolean =>
    typeof at === 'number'
      ? event.seq <= at
      : event.at.getTime() <= at.getTime()

  const steps = new Map<string, ReconstructedStep>()
  const path: string[] = []
  let lastSeq = -1
  let lastAt: Date | undefined

  for (const event of timeline) {
    if (!cutoff(event)) break
    lastSeq = event.seq
    lastAt = event.at

    let step = steps.get(event.stepName)
    if (!step) {
      step = {
        stepName: event.stepName,
        compensating: event.compensating,
        status: event.type,
        attemptCount: event.attemptCount,
        fromStepName: event.fromStepName,
      }
      steps.set(event.stepName, step)
      path.push(event.stepName)
    }
    step.status = event.type
    step.attemptCount = event.attemptCount
    if (event.fromStepName !== undefined) {
      step.fromStepName = event.fromStepName
    }
    if (event.type === 'pending') {
      delete step.result
      delete step.error
    }
    if (event.type === 'succeeded') {
      step.result = event.result
      step.error = undefined
    }
    if (event.type === 'failed' || event.type === 'cancelled') {
      step.error = event.error
    }
  }

  const orderedSteps = path.map((name) => steps.get(name)!)
  const results: Record<string, unknown> = {}
  for (const step of orderedSteps) {
    if (step.status === 'succeeded') {
      results[step.stepName] = step.result
    }
  }

  return {
    seq: lastSeq,
    at: lastAt,
    steps: orderedSteps,
    results,
    path,
    phase: derivePhase(orderedSteps),
  }
}

/** The run as its whole timeline leaves it. */
export function reconstructFinalState(
  timeline: RunTimeline
): ReconstructedRunState {
  return reconstructStateAt(timeline, timeline.length - 1)
}

function derivePhase(steps: ReconstructedStep[]): RunPhase {
  if (steps.length === 0) return 'pending'
  if (steps.some((s) => STEP_IN_FLIGHT_STATES.has(s.status))) return 'running'
  if (steps.some((s) => s.status === 'failed')) return 'failed'
  return 'idle'
}
