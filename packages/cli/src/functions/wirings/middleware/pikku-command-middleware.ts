import { pikkuSessionlessFunc } from '#pikku/function'
import { removeEmptyWiring } from '../../../utils/write-wiring-meta.js'
import { writeFileInDir } from '../../../utils/file-writer.js'
import { logCommandInfoAndTime } from '../../../middleware/log-command-info-and-time.js'
import { serializeMiddlewareImports } from './serialize-middleware-imports.js'

export const pikkuMiddleware = pikkuSessionlessFunc<void, boolean | undefined>({
  func: async ({ logger, config, getInspectorState }) => {
    const state = await getInspectorState()
    const { middleware } = state
    const { middlewareFile, packageMappings } = config

    let filesGenerated = false

    const hasHTTPGroups = state.http.routeMiddleware.size > 0
    const hasTagGroups = state.middleware.tagMiddleware.size > 0
    const hasDefinitions = Object.keys(state.middleware.definitions).length > 0
    const hasChannelMiddleware =
      state.channelMiddleware.tagMiddleware.size > 0 ||
      Object.keys(state.channelMiddleware.definitions).length > 0
    // A project whose only middleware is `addGlobalMiddleware([...])` over
    // middleware defined in a package (a session bridge, say) has no group and
    // no local definition, and used to generate no middleware file at all — so
    // the registration never ran.
    // `globalFiles` is the current record, but the serializer also still reads
    // `global:*` out of `instances` so that a state serialized by an older
    // inspector keeps working. This gate decides whether the serializer runs at
    // all, so it has to accept exactly what the serializer accepts — otherwise
    // an older state is dropped here and the file it needed is never written.
    const hasGlobalMiddleware =
      (state.middleware.globalFiles?.size ?? 0) > 0 ||
      Object.keys(state.middleware.instances).some((id) =>
        id.startsWith('global:')
      )

    if (
      hasHTTPGroups ||
      hasTagGroups ||
      hasDefinitions ||
      hasChannelMiddleware ||
      hasGlobalMiddleware
    ) {
      const metaData = state.middlewareGroupsMeta

      await writeFileInDir(
        logger,
        config.middlewareGroupsMetaJsonFile,
        JSON.stringify(metaData, null, 2)
      )

      await writeFileInDir(
        logger,
        middlewareFile,
        serializeMiddlewareImports(
          middlewareFile,
          middleware,
          state.http,
          packageMappings,
          state
        )
      )

      filesGenerated = true
    } else {
      await removeEmptyWiring(
        logger,
        config.outDir,
        config.middlewareGroupsMetaJsonFile,
        middlewareFile
      )
    }

    return filesGenerated
  },
  middleware: [
    logCommandInfoAndTime({
      commandStart: 'Serializing Pikku middleware',
      commandEnd: 'Serialized Pikku middleware',
    }),
  ],
})
