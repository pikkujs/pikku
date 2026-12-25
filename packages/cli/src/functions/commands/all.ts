import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { WorkflowService } from '@pikku/core/workflow'
import { pikkuVoidFunc } from '#pikku/function'
import { withCodegenLock } from '../../utils/codegen-lock.js'
import { computeMetaDiff, readMetaSnapshot } from '../../utils/meta-diff.js'
import {
  repairStaleLeaves,
  repairStubScenarioBarrel,
} from '../../utils/stale-leaves.js'
import { INCOMPLETE_FILE } from '../wirings/checks/read-checks.js'

export const all = pikkuVoidFunc({
  remote: true,
  func: async (
    { workflowService, logger, config, variables },
    _data,
    { rpc }
  ) => {
    await withCodegenLock(logger, config.outDir, async (ownsLock) => {
      // Left behind by a run that fails or is stopped, for `pikku validate`.
      const incomplete = join(config.outDir, INCOMPLETE_FILE)
      await mkdir(config.outDir, { recursive: true })
      if (ownsLock) await writeFile(incomplete, '')

      await repairStaleLeaves(logger, config)
      await repairStubScenarioBarrel(logger, config)

      // --diff: snapshot the meta BEFORE codegen overwrites it, so we can report
      // exactly what this run changes. Cheap (a few small JSON reads), skipped
      // unless requested.
      const beforeMeta = config.diff ? readMetaSnapshot(config.outDir) : null

      // Drive the run directly (the CLI is always inline — no queueService) so we
      // can read back the per-step durations already recorded on each step's
      // state. startWorkflow runs the job to completion before returning in inline
      // mode and re-throws on failure, matching runToCompletion's behaviour.
      // Typed from @pikku/core directly: the callee is then the framework's own
      // method, which may take the wire (PKU942), whatever `#pikku` resolves to.
      const workflows: WorkflowService = workflowService
      const { runId } = await workflows.startWorkflow(
        'allWorkflow',
        {},
        { type: 'internal' },
        rpc,
        { inline: true }
      )

      // Reached only on success (startWorkflow re-throws → non-zero exit above),
      // so the diff never emits on a failed codegen. Print it as a single marker
      // line on stdout for the sandbox "what changed" build card to consume.
      if (beforeMeta) {
        const diff = computeMetaDiff(
          beforeMeta,
          readMetaSnapshot(config.outDir)
        )
        // eslint-disable-next-line no-console
        console.log(`PIKKU_DIFF ${JSON.stringify(diff)}`)
      }

      // Per-step timing breakdown for debugging slow runs (e.g. which inspector
      // re-runs dominate). Opt-in via PIKKU_TIMING so normal runs stay quiet.
      // Any non-empty value turns it on, as it did when this read process.env:
      // the variables service parses '0' and 'false', which would turn it off.
      const timing = await variables.get('PIKKU_TIMING')
      if (timing !== undefined && timing !== '') {
        const status = await workflowService.getRunStatus(runId)
        const rows = (status?.steps ?? [])
          .filter((s) => typeof s.duration === 'number')
          .sort((a, b) => (b.duration ?? 0) - (a.duration ?? 0))
        const total = rows.reduce((sum, s) => sum + (s.duration ?? 0), 0)
        logger.info(
          `[TIMING] pikku all — ${rows.length} steps, ${total}ms total (slowest first):`
        )
        for (const s of rows) {
          logger.info(
            `[TIMING]   ${String(s.duration).padStart(7)}ms  ${s.name}`
          )
        }
      }
      // A delegated main-package pass shares its parent’s tree and lock.
      if (ownsLock && !logger.hasCriticalErrors())
        await rm(incomplete, { force: true })
    })
  },
})
