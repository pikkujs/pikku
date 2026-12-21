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
import { scaffoldUsage, type ScaffoldCommand } from './enable-usage.js'

async function enableFeature(
  feature: ScaffoldCommand,
  logger: { info: (msg: string) => void },
  config: { configDir: string; globalHTTPPrefix?: string }
) {
  const configPath = join(config.configDir, 'pikku.config.json')
  const json = JSON.parse(await readFile(configPath, 'utf8'))
  json.scaffold ??= {}
  const settings = resolveScaffoldFeature(feature, json.scaffold[feature])
  if (settings.enabled) {
    logger.info(`scaffold.${feature} is already enabled`)
  } else {
    if (feature === 'analytics') {
      if (!Object.keys(json.backends ?? {}).length) {
        throw new PikkuCLIConfigError(
          'Analytics requires a backend. Run pikku backend new api first.'
        )
      }
      const created = await ensureEvents(config.configDir)
      if (created)
        logger.info(`Created ${created} with an example page_viewed event.`)
    }
    json.scaffold.pikkuDir ??= 'pikku'
    json.scaffold[feature] = true
    await writeFile(configPath, JSON.stringify(json, null, 2) + '\n', 'utf8')
    logger.info(`Enabled scaffold.${feature} in ${configPath}`)
  }

  const usage = scaffoldUsage(config.globalHTTPPrefix ?? '')[feature]
  if (feature === 'analytics') {
    const file = join(
      config.configDir,
      'packages/functions/src/definitions/analytics.ts'
    )
    if (existsSync(file) && (await readFile(file, 'utf8')) === sampleEvents) {
      usage.splice(
        -1,
        0,
        "  Use a route pattern without IDs or query strings in analytics.event('page_viewed', { path: routeId })."
      )
    }
  }
  logger.info(usage.join('\n'))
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
  await writeFile(file, sampleEvents, { flag: 'wx' })
  return file
}

const sampleEvents = `import { z } from 'zod'
import { defineAnalyticsEvents } from '@pikku/core/analytics'

export const analyticsEvents = defineAnalyticsEvents({
  page_viewed: z.object({ path: z.string().max(512) }),
})
`

export const enableAnalytics = pikkuVoidFunc({
  func: async ({ logger, config }) =>
    enableFeature('analytics', logger, config),
})
