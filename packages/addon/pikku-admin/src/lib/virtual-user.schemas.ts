import { z } from 'zod'

/**
 * The same bounds `scaffold.virtualUser` puts on its `runVirtualUser` and
 * `setVirtualUserSchedule`, so a call means the same thing through either door.
 *
 * The dispositions are listed rather than read from `DISPOSITIONS`: that lives
 * behind `@pikku/core/virtual-user`, whose barrel loads the virtual-user runtime,
 * and a schema module is loaded by every app that wires this addon.
 */
export const VirtualUserDisposition = z.enum([
  'realistic',
  'careless',
  'newcomer',
  'stale',
  'auditor',
  'adversarial',
  'accountable',
])

/** Where one run stops. How often runs happen is the schedule's business. */
export const VirtualUserBudget = z.object({
  steps: z.number().int().min(1).max(500).optional(),
  mutations: z.number().int().min(0).max(500).optional(),
  durationMs: z.number().int().min(1000).max(3_600_000).optional(),
})

export const RunVirtualUserInput = z.object({
  /** A virtual user id from `defineVirtualUsers()`. */
  virtualUserId: z.string().min(1),
  /** Situational goals, run alongside what the virtual user durably wants. */
  goals: z.array(z.string().min(1)).max(20).optional(),
  /** Ids and slugs from an earlier run, replayed as this user's notes on turn one. */
  memory: z.record(z.string(), z.string()).optional(),
  /** Overrides the declared disposition for this run only. */
  disposition: VirtualUserDisposition.optional(),
  budget: VirtualUserBudget.optional(),
  /** Fixed seed, so a run replays into the same finding. */
  seed: z.number().int().optional(),
})

export const RunVirtualUserOutput = z.object({
  runId: z.string(),
})

export const SetVirtualUserScheduleInput = z.object({
  virtualUserId: z.string().min(1),
  /** Off until something says otherwise: a schedule costs money on every tick. */
  enabled: z.boolean().optional(),
  disposition: VirtualUserDisposition.optional(),
  goals: z.array(z.string().min(1)).max(20).optional(),
  budget: VirtualUserBudget.nullable().optional(),
  minIntervalMs: z.number().int().min(60_000).optional(),
  maxIntervalMs: z.number().int().min(60_000).optional(),
  /** ISO. Omitted on a new schedule means the virtual user is due at once. */
  nextRunAt: z.string().optional(),
})

export const SetVirtualUserScheduleOutput = z.object({
  virtualUserId: z.string(),
  enabled: z.boolean(),
  disposition: VirtualUserDisposition,
  goals: z.array(z.string()),
  budget: VirtualUserBudget.nullable(),
  minIntervalMs: z.number(),
  maxIntervalMs: z.number(),
  nextRunAt: z.string(),
  lastRunId: z.string().nullable(),
  lastRunAt: z.string().nullable(),
  /** What `defineVirtualUsers()` says now, beside what the row is running. */
  declared: z.object({
    disposition: VirtualUserDisposition,
    goals: z.array(z.string()),
  }),
})
