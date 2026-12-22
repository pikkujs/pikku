import { pikkuSessionlessFunc } from '#pikku/function'
import { serializeFileImports } from '../../../utils/file-imports-serializer.js'
import { writeFileInDir } from '../../../utils/file-writer.js'
import { logCommandInfoAndTime } from '../../../middleware/log-command-info-and-time.js'
import { writeWiringMeta } from '../../../utils/write-wiring-meta.js'
import {
  serializeMessagingMeta,
  serializeMessagingMetaTS,
} from './serialize-messaging-meta.js'

export const pikkuMessaging = pikkuSessionlessFunc<void, boolean | undefined>({
  func: async ({ logger, config, getInspectorState }) => {
    const visitState = await getInspectorState()
    const {
      messagingWiringFile,
      messagingWiringMetaFile,
      messagingWiringMetaJsonFile,
      packageMappings,
      schema,
    } = config
    const { messaging } = visitState

    if (Object.keys(messaging.meta).length === 0) {
      return undefined
    }

    const fullMeta = serializeMessagingMeta(messaging.meta)
    const supportsImportAttributes = schema?.supportsImportAttributes ?? false

    await writeWiringMeta({
      logger,
      meta: fullMeta,
      metaJsonFile: messagingWiringMetaJsonFile,
      metaFile: messagingWiringMetaFile,
      packageMappings,
      supportsImportAttributes,
      serializeMetaTS: ({ jsonImportPath }) =>
        serializeMessagingMetaTS(jsonImportPath, supportsImportAttributes),
    })

    await writeFileInDir(
      logger,
      messagingWiringFile,
      serializeFileImports(
        'wireMessaging',
        messagingWiringFile,
        messaging.files,
        packageMappings
      )
    )

    return true
  },
  middleware: [
    logCommandInfoAndTime({
      commandStart: 'Finding messaging registrations',
      commandEnd: 'Found messaging registrations',
    }),
  ],
})
