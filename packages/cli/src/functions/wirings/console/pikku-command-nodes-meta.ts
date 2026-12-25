import { pikkuSessionlessFunc } from '#pikku/function'
import { ErrorCode } from '@pikku/inspector'
import { logCommandInfoAndTime } from '../../../middleware/log-command-info-and-time.js'
import { readFile } from 'fs/promises'
import { join, isAbsolute } from 'path'
import { writeMetaSidecar } from '../../../utils/write-wiring-meta.js'
import { validateAndBuildSecretDefinitionsMeta } from '@pikku/core/secret'
import { isExtension } from '../package/addon-extension.js'

const loadIcon = async (
  iconPath: string | undefined,
  rootDir: string,
  logger: any
): Promise<string | undefined> => {
  if (!iconPath) return undefined

  const fullPath = isAbsolute(iconPath) ? iconPath : join(rootDir, iconPath)

  try {
    const content = await readFile(fullPath, 'utf-8')

    const trimmed = content.trim()
    if (!trimmed.startsWith('<svg') && !trimmed.startsWith('<?xml')) {
      logger.warn(`Icon file is not a valid SVG: ${fullPath}`)
      return undefined
    }

    return trimmed.replace(/<\?xml[^?]*\?>\s*/g, '').trim()
  } catch {
    logger.warn(`Could not load icon: ${fullPath}`)
    return undefined
  }
}

export const pikkuNodesMeta = pikkuSessionlessFunc<void, boolean | undefined>({
  func: async ({ logger, config, getInspectorState }) => {
    const state = await getInspectorState()
    const { nodes, secrets } = state
    const { addonMetaJsonFile, addon, rootDir } = config
    const addonMeta = typeof addon === 'object' ? addon : undefined

    const secretsMeta = validateAndBuildSecretDefinitionsMeta(
      secrets.definitions,
      state.schemaLookup
    )

    const hasNodes = Object.keys(nodes.meta).length > 0
    const hasSecrets = secrets.definitions.length > 0
    const extension = isExtension(addon) || undefined
    const hasPackageMeta =
      !!addonMeta?.icon || !!addonMeta?.displayName || !!extension
    const hasParentServices =
      (state.addonRequiredParentServices?.length ?? 0) > 0

    if (!hasNodes && !hasSecrets && !hasPackageMeta && !hasParentServices) {
      return undefined
    }

    const allowedCategories = addonMeta?.categories
    if (allowedCategories && allowedCategories.length > 0) {
      for (const [name, meta] of Object.entries(nodes.meta) as [
        string,
        any,
      ][]) {
        if (!allowedCategories.includes(meta.category)) {
          logger.critical(
            ErrorCode.INVALID_VALUE,
            `Node '${name}' has invalid category '${meta.category}'. ` +
              `Allowed categories: ${allowedCategories.join(', ')}`
          )
        }
      }
    }

    const outputMeta: Record<string, any> = {}
    for (const [name, meta] of Object.entries(nodes.meta) as [string, any][]) {
      const { icon: _icon, ...nodeMetaWithoutIcon } = meta
      outputMeta[name] = nodeMetaWithoutIcon
    }

    const packageIcon = await loadIcon(addonMeta?.icon, rootDir, logger)

    const serverlessIncompatible =
      addonMeta && 'serverlessIncompatible' in addonMeta
        ? (addonMeta as any).serverlessIncompatible
        : undefined

    const metaData: Record<string, any> = {
      nodes: outputMeta,
      secrets: secretsMeta,
      package: {
        displayName: addonMeta?.displayName,
        description: addonMeta?.description,
        icon: packageIcon,
        categories: addonMeta?.categories,
        extension,
      },
    }

    if (serverlessIncompatible && serverlessIncompatible.length > 0) {
      metaData.serverlessIncompatible = serverlessIncompatible
    }

    if (hasParentServices) {
      metaData.requiredParentServices = state.addonRequiredParentServices
    }

    if (addonMetaJsonFile && config.addon) {
      await writeMetaSidecar({
        logger,
        meta: metaData,
        metaJsonFile: addonMetaJsonFile,
        ignoreModifyComment: true,
      })
    }

    return true
  },
  middleware: [
    logCommandInfoAndTime({
      commandStart: 'Generating nodes metadata',
      commandEnd: 'Generated nodes metadata',
    }),
  ],
})
