import { findPikkuRoot } from '@pikku/code-edit/verify'
import { z } from 'zod'
import { pikkuSessionlessFunc } from '#pikku/function'
import {
  findProjectRoot,
  guardProjectChecks,
  ValidateOutput,
  ValidateRequest,
} from '../validate/validate.js'

export const ValidatePlan = z.object({
  runId: z.string(),
  checks: z.array(z.object({ index: z.number(), name: z.string() })),
})

export const ValidateCheckStep = z.object({
  runId: z.string(),
  index: z.number(),
})

export const ValidateReportStep = z.object({ runId: z.string() })

/** Works out which checks apply, and where. */
export const pikkuValidatePlan = pikkuSessionlessFunc({
  input: ValidateRequest,
  output: ValidatePlan,
  func: async (
    { validateRuns },
    { startDir, codegen, skipFrontends, ...options },
    { rpc }
  ) =>
    validateRuns.start(await findProjectRoot(startDir), {
      ...options,
      ownChecks: true,
      projectChecks: guardProjectChecks((request) =>
        (rpc.invoke as any)('cloudCli:CloudProjectChecks', request)
      ),
      verify: {
        codegen,
        strict: options.strict,
        skipFrontends,
        pikkuCli: process.argv[1],
        rootDir: findPikkuRoot(startDir) ?? undefined,
      },
    }),
})

export const pikkuValidateCheck = pikkuSessionlessFunc({
  input: ValidateCheckStep,
  func: async ({ validateRuns }, { runId, index }) =>
    validateRuns.run(runId, index),
})

export const pikkuValidateReport = pikkuSessionlessFunc({
  input: ValidateReportStep,
  output: ValidateOutput,
  func: async ({ validateRuns }, { runId }) => validateRuns.finish(runId),
})
