import { z } from 'zod'

/**
 * Beside the commands rather than inside them, for the reason
 * `app-new.schemas.ts` gives.
 */

export const CiInput = z.object({
  provider: z.string().optional(),
  deploy: z.boolean().optional(),
  skipTests: z.boolean().optional(),
  keepWorktree: z.boolean().optional(),
  worktreeDir: z.string().optional(),
  auditBaseline: z.string().optional(),
  migrationsApplied: z.boolean().optional(),
  secretsSet: z.boolean().optional(),
  skipDeployChecks: z.boolean().optional(),
  allowDestructive: z.boolean().optional(),
  platformServices: z.array(z.string()).optional(),
  providerModules: z.array(z.string()).optional(),
})
export type CiInput = z.infer<typeof CiInput>

export const CiRun = z.object({
  dir: z.string(),
  /** Set when `dir` is a throwaway worktree: nothing there has been installed. */
  inWorktree: z.boolean(),
  /** The caller lets `db migrate` apply destructive migrations. A worktree's own database allows them without it. */
  allowDestructive: z.boolean(),
  provider: z.string().optional(),
  deploy: z.boolean(),
  runTests: z.boolean(),
  hasDb: z.boolean(),
  auditBaseline: z.string().optional(),
  migrationsApplied: z.boolean(),
  secretsSet: z.boolean(),
  skipDeployChecks: z.boolean(),
  /**
   * The host's `--platformServices` modules, handed to the plan stage: paths
   * made absolute against the project, so they still point at the host's file
   * from inside the worktree; packages as given, resolved by the worktree's
   * own install.
   */
  platformServices: z.array(z.string()),
  /**
   * The host's `--providerModules` entries (`<provider>=<module>`), handed to the
   * plan and apply stages with the module made absolute the way
   * `platformServices` are, so a provider installed beside the host is found
   * from inside the worktree and the project's own files stay untouched.
   */
  providerModules: z.array(z.string()),
  /** Holds the result files. Outside `dir`, so it survives a removed worktree. */
  stateDir: z.string(),
  /** Project paths as `dir` sees them. */
  configFile: z.string(),
  outDir: z.string(),
  scaffoldDir: z.string(),
  sourceDirs: z.array(z.string()),
})
export type CiRun = z.infer<typeof CiRun>

export const CiStage = z.enum([
  'install',
  'bootstrap',
  'dbMigrate',
  'all',
  'lint',
  'validate',
  'audit',
  'test',
  'appBuild',
  'appBuildServed',
  'appBuildRest',
  'plan',
  'apply',
])
export type CiStage = z.infer<typeof CiStage>

export const CiStepInput = z.object({
  /** Run side by side. Every one finishes before the step reports a failure. */
  stages: z.array(CiStage),
  run: CiRun,
})
export type CiStepInput = z.infer<typeof CiStepInput>

export const CiRunInput = z.object({ run: CiRun })
export type CiRunInput = z.infer<typeof CiRunInput>
