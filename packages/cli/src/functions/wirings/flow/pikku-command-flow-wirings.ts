import { pikkuSessionlessFunc } from '#pikku/function'
import { getLeafImportPath } from '../../../utils/leaf-import-path.js'
import { writeFileInDir } from '../../../utils/file-writer.js'
import { logCommandInfoAndTime } from '../../../middleware/log-command-info-and-time.js'
import { removeLegacyScaffoldFile } from '../../../utils/remove-legacy-scaffold-file.js'
import {
  flowFunctionGrants,
  serializeFlowWirings,
} from './serialize-flow-wirings.js'

export const pikkuFlowWirings = pikkuSessionlessFunc<void, boolean>({
  func: async ({ logger, config }) => {
    if (config.scaffold?.flow && config.flowWiringsFile) {
      await writeFileInDir(
        logger,
        config.flowWiringsFile,
        serializeFlowWirings(
          (leaf) => getLeafImportPath(config.flowWiringsFile!, leaf, config),
          flowFunctionGrants(config.scaffold.flow)
        )
      )
      await removeLegacyScaffoldFile(config.flowWiringsFile)
      return true
    }
    return false
  },
  middleware: [
    logCommandInfoAndTime({
      commandStart: 'Generating Flow Wirings',
      commandEnd: 'Generated Flow Wirings',
    }),
  ],
})
