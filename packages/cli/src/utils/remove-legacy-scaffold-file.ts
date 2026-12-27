import { rm } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { PikkuCLIConfig } from '../../types/config.js'
import { remoteJobsSchemasFile } from './remote-jobs-schemas-file.js'
import { analyticsSchemasFile } from './analytics-schemas-file.js'
import {
  analyticsOriginLockEnabled,
  resolveScaffoldFeature,
} from './resolve-scaffold-feature.js'

const scaffoldFiles = (config: PikkuCLIConfig): (string | undefined)[] => {
  const authDir = config.authFile ? dirname(config.authFile) : undefined
  return [
    config.flowWiringsFile,
    config.webhookWorkersFile,
    config.webhookSchemasFile,
    config.workflowRoutesFile,
    config.workflowRoutesSchemasFile,
    config.publicRpcFile,
    config.publicRpcSchemasFile,
    config.analyticsFile,
    analyticsSchemasFile(config.analyticsFile),
    config.analyticsOriginFile,
    config.corsFile,
    config.corsOriginsFile,
    config.featureFlagsFile,
    config.otlpRunsFile,
    config.incidentsFile,
    config.messagingFile,
    config.meshRpcWorkersFile,
    config.meshRpcSchemasFile,
    config.remoteJobsFile,
    remoteJobsSchemasFile(config.remoteJobsFile),
    config.publicAgentFile,
    config.publicAgentSchemasFile,
    config.scenariosFunctionsFile,
    config.scenariosSchemasFile,
    config.eventsChannelFile,
    config.eventsSchemasFile,
    config.authFile,
    authDir ? join(authDir, 'auth-secrets.gen.ts') : undefined,
    authDir ? join(authDir, 'auth-middleware.gen.ts') : undefined,
  ]
}

export const removeLegacyScaffoldFile = async (file: string) => {
  const legacy = join(dirname(dirname(file)), basename(file))
  if (legacy !== file && existsSync(legacy)) {
    await rm(legacy, { force: true })
  }
}

/**
 * Delete scaffolds pikku has stopped generating.
 *
 * The scenario instrumentation scaffold is why this exists: those four functions
 * are pikku's own and are now registered by `pikku dev` itself, because as project
 * source they were indistinguishable from application code and shipped —
 * `expose: true` — in every deployed bundle. The inspector ignores them by name so
 * an unregenerated project is already safe, but the file is then dead code that
 * still imports `zod`, so it goes.
 *
 * A leftover user-admin scaffold still registers `pikkuAdminListUsers` and its
 * five siblings, so a project installing `@pikku/addon-admin` would answer to
 * two spellings of the same six calls. Named by path: there is no longer a
 * `scaffold.userAdmin` field to derive one from.
 *
 * Unlike `pruneLegacyScaffoldFiles`, which removes a file from a path pikku used
 * to write to, this removes a file pikku no longer writes at all.
 */
export const removeRetiredScaffoldFiles = async (config: PikkuCLIConfig) => {
  for (const file of [
    config.scenariosFunctionsFile,
    config.scenariosSchemasFile,
    ...(config.resolvedScaffoldDir
      ? [
          join(config.resolvedScaffoldDir, 'graph', 'graph.wirings.gen.ts'),
          join(config.resolvedScaffoldDir, 'graph.wirings.gen.ts'),
          join(config.resolvedScaffoldDir, 'admin', 'user-admin.gen.ts'),
          join(
            config.resolvedScaffoldDir,
            'admin',
            'user-admin.schemas.gen.ts'
          ),
        ]
      : []),
  ]) {
    if (file && existsSync(file)) {
      await rm(file, { force: true })
    }
  }
}

/**
 * Entry points a scaffold may still import that nothing resolves any more: the
 * two #596 renamed, and the `#pikku` hub #1308 replaced with per-wiring leaves.
 * The hub was the project's own file, so a scaffold names it by a relative path
 * rather than by package — matching on the file name is what catches it wherever
 * `outDir` sits.
 */
const REMOVED_ENTRY_POINTS = [
  '@pikku/core/ai-agent',
  '@pikku/core/ai-scorer',
  'pikku-types.gen.js',
]

/**
 * Delete agent scaffolds that import an entry point pikku no longer publishes.
 *
 * A scaffold is written once, when missing, and left alone afterwards so a
 * project can edit it. That is the right default until the import at the top
 * stops resolving: the file then fails to compile and pikku will not replace it,
 * because it is still there. Deleting it puts it back in the missing set, so the
 * same `pikku all` regenerates it against the current entry point.
 *
 * Only the specifiers above count as stale. Anything a
 * project added to the file is lost with it — which is why this is keyed to an
 * import that cannot compile rather than to the file simply being out of date.
 */
export const refreshScaffoldsImportingRemovedEntryPoints = async (
  config: PikkuCLIConfig
) => {
  for (const file of [config.publicAgentFile, config.publicAgentSchemasFile]) {
    if (!file || !existsSync(file)) continue
    const contents = readFileSync(file, 'utf-8')
    if (REMOVED_ENTRY_POINTS.some((entry) => contents.includes(entry))) {
      await rm(file, { force: true })
    }
  }
}

export const pruneLegacyScaffoldFiles = async (config: PikkuCLIConfig) => {
  for (const file of scaffoldFiles(config)) {
    if (file) {
      await removeLegacyScaffoldFile(file)
    }
  }
}

const GENERATED_MARKER = '// AUTO-GENERATED by pikku CLI'

/**
 * Delete the generated CORS, analytics-origin and attention files whose option
 * has been turned off. Left behind, the attention file would keep its timer
 * scheduled and its two calls exposed. Only the default attention path is known
 * once the option is off.
 *
 * This runs before the first inspection, not inside the generators: a file
 * removed after the inspector has seen it is still imported by the
 * `pikku-middleware.gen.ts` written in the same run, which then points at
 * nothing until the next one. A file without the generated marker is the
 * project's own and is never touched.
 */
export const removeDisabledOriginScaffolds = async (config: PikkuCLIConfig) => {
  const corsOn = resolveScaffoldFeature('cors', config.scaffold?.cors).enabled
  const lockOn = analyticsOriginLockEnabled(config.scaffold)
  const attentionDir =
    !config.scaffold?.attention && config.resolvedScaffoldDir
      ? join(config.resolvedScaffoldDir, 'attention')
      : undefined
  const stale = [
    !config.scaffold?.incidents && config.resolvedScaffoldDir
      ? join(config.resolvedScaffoldDir, 'incidents', 'incidents.gen.ts')
      : undefined,
    !config.scaffold?.messaging && config.resolvedScaffoldDir
      ? join(config.resolvedScaffoldDir, 'messaging', 'messaging.gen.ts')
      : undefined,
    attentionDir && join(attentionDir, 'attention.gen.ts'),
    attentionDir && join(attentionDir, 'attention.schemas.gen.ts'),
    lockOn ? undefined : config.analyticsOriginFile,
    corsOn ? undefined : config.corsFile,
    corsOn || lockOn ? undefined : config.corsOriginsFile,
  ]
  for (const file of stale) {
    if (
      file &&
      existsSync(file) &&
      readFileSync(file, 'utf-8').includes(GENERATED_MARKER)
    ) {
      await rm(file, { force: true })
    }
  }
}
