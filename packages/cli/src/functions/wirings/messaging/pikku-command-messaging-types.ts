import { pikkuSessionlessFunc } from '#pikku/function'
import { writeFileInDir } from '../../../utils/file-writer.js'
import { singletonServicesTypeRef } from '../../../utils/singleton-services-type-ref.js'
import { logCommandInfoAndTime } from '../../../middleware/log-command-info-and-time.js'
import { serializeMessagingTypes } from './serialize-messaging-types.js'

export const pikkuMessagingTypes = pikkuSessionlessFunc<
  { bootstrap?: boolean },
  void
>({
  func: async ({ logger, config, getInspectorState }, data) => {
    const { messagingTypesFile } = config
    const visitState = await getInspectorState(
      false,
      true,
      data?.bootstrap ?? false
    )

    const { singletonServicesType } = visitState.filesAndMethods

    if (!singletonServicesType) {
      throw new Error('SingletonServices type not found')
    }

    const services = singletonServicesTypeRef(
      visitState,
      config,
      messagingTypesFile
    )

    const content = serializeMessagingTypes(services.import, services.name, {
      addon: !!config.addon,
    })
    await writeFileInDir(logger, messagingTypesFile, content)
  },
  middleware: [
    logCommandInfoAndTime({
      commandStart: 'Creating messaging types',
      commandEnd: 'Created messaging types',
    }),
  ],
})
