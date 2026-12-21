import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join, matchesGlob } from 'node:path'
import { pikkuVoidFunc } from '#pikku/function'
import { commitSetup, type SetupEdit } from '../../utils/commit-setup.js'
import { PikkuCLIConfigError } from '../../utils/pikku-cli-config-error.js'
import { findMainEntry } from '../../utils/project-packages.js'
import { resolveScaffoldFeature } from '../../utils/resolve-scaffold-feature.js'
import { scaffoldUsage, type ScaffoldCommand } from './enable-usage.js'

async function enableFeature(
  feature: ScaffoldCommand,
  logger: { info: (msg: string) => void },
  config: { configDir: string; globalHTTPPrefix?: string },
  prepare?: () => Promise<SetupEdit | undefined>
) {
  const configPath = join(config.configDir, 'pikku.config.json')
  const original = await readFile(configPath, 'utf8')
  const json = JSON.parse(original)
  json.scaffold ??= {}
  const settings = resolveScaffoldFeature(feature, json.scaffold[feature])
  if (settings.enabled) {
    logger.info(`scaffold.${feature} is already enabled`)
  } else {
    if (feature === 'analytics' && !Object.keys(json.backends ?? {}).length) {
      throw new PikkuCLIConfigError(
        'Analytics requires a backend. Run pikku backend new api first.'
      )
    }
    const sample = await prepare?.()
    json.scaffold.pikkuDir ??= 'pikku'
    json.scaffold[feature] = true
    commitSetup(config.configDir, [
      ...(sample ? [sample] : []),
      {
        path: configPath,
        before: original,
        after: JSON.stringify(json, null, 2) + '\n',
      },
    ])
    if (sample)
      logger.info(`Created ${sample.path} with an example page_viewed event.`)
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

export const enableAI = pikkuVoidFunc({
  func: async ({ logger, config }) => enableFeature('ai', logger, config),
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

function sampleDeclaration(root: string, ignoreFiles: string[] = []) {
  const src = join(root, 'packages/functions/src')
  if (
    findMainEntry(root) !== join('packages', 'functions') ||
    !existsSync(src)
  ) {
    throw new PikkuCLIConfigError(
      'Declare defineAnalyticsEvents in your backend source before enabling analytics.'
    )
  }
  const declaration = 'src/definitions/analytics.ts'
  if (ignoreFiles.some((pattern) => matchesGlob(declaration, pattern))) {
    throw new PikkuCLIConfigError(
      'ignoreFiles excludes the analytics sample. Declare defineAnalyticsEvents in an inspected backend file first.'
    )
  }
  const file = join(root, 'packages/functions', declaration)
  if (existsSync(file)) {
    throw new PikkuCLIConfigError(
      `Add a defineAnalyticsEvents declaration to ${file} before enabling analytics.`
    )
  }
  return { path: file, after: sampleEvents }
}

const sampleEvents = `import { z } from 'zod'
import { defineAnalyticsEvents } from '@pikku/core/analytics'

export const analyticsEvents = defineAnalyticsEvents({
  page_viewed: z.object({ path: z.string().max(512) }),
})
`

export const enableAnalytics = pikkuVoidFunc({
  func: async ({ logger, config, getInspectorState }) =>
    enableFeature('analytics', logger, config, async () => {
      const state = await getInspectorState(false, false, false, true)
      if (!state.analytics?.length)
        return sampleDeclaration(config.configDir, config.ignoreFiles)
    }),
})
