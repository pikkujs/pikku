import type { MessagingMeta } from '@pikku/core/messaging'
import { serializeMetaTS } from '../../../utils/serialize-meta-ts.js'

export const serializeGatewayMeta = (gatewayMeta: MessagingMeta) => {
  return gatewayMeta
}

export const serializeGatewayMetaTS = (
  jsonImportPath: string,
  supportsImportAttributes: boolean
) => {
  return serializeMetaTS({
    jsonImportPath,
    supportsImportAttributes,
    pikkuStateNamespace: 'gateway',
    pikkuStateKey: 'meta',
    metaTypeImport: '@pikku/core/messaging',
    metaTypeName: 'MessagingMeta',
  })
}
