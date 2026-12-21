import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pikkuVoidFunc } from '#pikku/function'
import { PikkuCLIConfigError } from '../../utils/pikku-cli-config-error.js'
import { findSourceFiles } from '../../utils/find-source-files.js'
import {
  findMainEntry,
  projectSourceDirs,
} from '../../utils/project-packages.js'
import { resolveScaffoldFeature } from '../../utils/resolve-scaffold-feature.js'

type SurfaceFeature =
  | 'rpc'
  | 'scenarios'
  | 'agent'
  | 'analytics'
  | 'workflow'
  | 'events'
  | 'meshRpc'
  | 'remoteJobs'

type WorkerFeature = 'webhook'

type Feature = SurfaceFeature | WorkerFeature

async function enableFeature(
  feature: Feature,
  logger: { info: (msg: string) => void },
  config: { configDir: string }
) {
  const configPath = join(config.configDir, 'pikku.config.json')
  const raw = await readFile(configPath, 'utf-8')
  const json = JSON.parse(raw)

  json.scaffold ??= {}
  if (resolveScaffoldFeature(feature, json.scaffold[feature]).enabled) {
    logger.info(`scaffold.${feature} is already enabled`)
    return
  }
  json.scaffold.pikkuDir ??= 'pikku'
  json.scaffold[feature] = true

  await writeFile(configPath, JSON.stringify(json, null, 2) + '\n', 'utf-8')
  logger.info(`Enabled scaffold.${feature} in ${configPath}`)
}

export const enableRpc = pikkuVoidFunc({
  func: async ({ logger, config }) => enableFeature('rpc', logger, config),
})

export const enableScenarios = pikkuVoidFunc({
  func: async ({ logger, config }) =>
    enableFeature('scenarios', logger, config),
})

export const enableAgent = pikkuVoidFunc({
  func: async ({ logger, config }) => enableFeature('agent', logger, config),
})

export const enableWorkflow = pikkuVoidFunc({
  func: async ({ logger, config }) => enableFeature('workflow', logger, config),
})

export const enableEvents = pikkuVoidFunc({
  func: async ({ logger, config }) => enableFeature('events', logger, config),
})

export const enableMeshRpc = pikkuVoidFunc({
  func: async ({ logger, config }) => enableFeature('meshRpc', logger, config),
})

export const enableRemoteJobs = pikkuVoidFunc({
  func: async ({ logger, config }) =>
    enableFeature('remoteJobs', logger, config),
})

export const enableWebhook = pikkuVoidFunc({
  func: async ({ logger, config }) => enableFeature('webhook', logger, config),
})

async function ensureEvents(root: string) {
  const sources = await findSourceFiles(root, projectSourceDirs(root), [])
  for (const file of sources) {
    if (/\bdefineAnalyticsEvents\s*\(/.test(await readFile(file, 'utf8')))
      return
  }
  const src = join(root, 'packages/functions/src')
  if (
    findMainEntry(root) !== join('packages', 'functions') ||
    !existsSync(src)
  ) {
    throw new PikkuCLIConfigError(
      'Declare defineAnalyticsEvents in your backend source before enabling analytics.'
    )
  }
  const dir = join(src, 'definitions')
  await mkdir(dir, { recursive: true })
  const file = join(dir, 'analytics.ts')
  if (existsSync(file)) {
    throw new PikkuCLIConfigError(
      `Add a defineAnalyticsEvents declaration to ${file} before enabling analytics.`
    )
  }
  await writeFile(
    file,
    `import { z } from 'zod'
import { defineAnalyticsEvents } from '@pikku/core/analytics'

export const analyticsEvents = defineAnalyticsEvents({
  page_viewed: z.object({ path: z.string().max(512) }),
})
`,
    { flag: 'wx' }
  )
  return file
}

export const enableAnalytics = pikkuVoidFunc({
  func: async ({ logger, config }) => {
    if (!Object.keys(config.backends ?? {}).length) {
      throw new PikkuCLIConfigError(
        'Analytics requires a backend. Run pikku backend new api first.'
      )
    }
    const created = await ensureEvents(config.configDir)
    if (created)
      logger.info(`Created ${created} with an example page_viewed event.`)
    await enableFeature('analytics', logger, config)
    logger.info(
      'Declare events with defineAnalyticsEvents, then run pikku all to generate the backend ingest. No frontend files were changed.\n' +
        'For local SQLite, run pikku db generate. Review any new migration before running pikku db migrate.\n' +
        'For browser events, check that CORS_ORIGINS allows the frontend origin (scheme, host and port). Keep the origin check enabled.\n' +
        'Optional React setup with @pikku/react and the generated AnalyticsEvent type (clientFiles.typesFile or analytics.gen.ts)\n' +
        "  Add analytics: createAnalytics<AnalyticsEvent>({ endpoint: () => apiUrl() + '/analytics' }) to the instance passed to PikkuProvider. Use your API base URL and reuse any existing provider and client.\n" +
        '  In a component, const analytics = usePikkuAnalytics<AnalyticsEvent>() returns the client. Call analytics.event(name, props) for a declared event.' +
        (created
          ? "\n  Example for the sample event using a route pattern without IDs or query strings\n  analytics.event('page_viewed', { path: routeId })"
          : '')
    )
  },
})
