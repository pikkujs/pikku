import type { MessagingMeta } from '@pikku/core/messaging'
import { serializeMetaTS } from '../../../utils/serialize-meta-ts.js'

export const serializeMessagingMeta = (messagingMeta: MessagingMeta) => {
  return messagingMeta
}

export const serializeMessagingMetaTS = (
  jsonImportPath: string,
  supportsImportAttributes: boolean
) => {
  return serializeMetaTS({
    jsonImportPath,
    supportsImportAttributes,
    pikkuStateNamespace: 'messaging',
    pikkuStateKey: 'meta',
    metaTypeImport: '@pikku/core/messaging',
    metaTypeName: 'MessagingMeta',
  })
}
