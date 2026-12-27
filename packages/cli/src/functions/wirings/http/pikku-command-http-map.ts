import { pikkuSessionlessFunc } from '#pikku/function'
import { writeFileInDir } from '../../../utils/file-writer.js'
import { logCommandInfoAndTime } from '../../../middleware/log-command-info-and-time.js'
import { serializeTypedHTTPWiringsMap } from './serialize-typed-http-map.js'
import { writeCustomTypesFile } from '../../../utils/custom-types-file.js'

export const pikkuHTTPMap = pikkuSessionlessFunc<void, void>({
  func: async ({ logger, config, getInspectorState }) => {
    const { http, functions, addonFunctions, resolvedIOTypes, rpc } =
      await getInspectorState()
    const {
      httpMapDeclarationFile,
      rpcInternalMapDeclarationFile,
      packageMappings,
    } = config

    const content = serializeTypedHTTPWiringsMap(
      logger,
      httpMapDeclarationFile,
      packageMappings,
      functions.typesMap,
      http.meta,
      http.metaInputTypes,
      resolvedIOTypes,
      rpcInternalMapDeclarationFile,
      config.customTypesDeclarationFile,
      rpc?.wireAddonDeclarations,
      addonFunctions
    )
    await writeCustomTypesFile(
      logger,
      config.customTypesDeclarationFile,
      packageMappings,
      functions.typesMap
    )
    await writeFileInDir(logger, httpMapDeclarationFile, content)
  },
  middleware: [
    logCommandInfoAndTime({
      commandStart: 'Creating HTTP map',
      commandEnd: 'Created HTTP map',
    }),
  ],
})
