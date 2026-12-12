import { pikkuHarnessWorkflowFunc } from '@pikku/harness'
import { verifierRunnableHarness } from './build.harness.js'

export const verifierHarnessRun = pikkuHarnessWorkflowFunc({
  harness: verifierRunnableHarness,
  auth: false,
})
