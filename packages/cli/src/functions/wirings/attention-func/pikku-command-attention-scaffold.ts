import { pikkuSessionlessFunc } from '#pikku/function'
import { getLeafImportPath } from '../../../utils/leaf-import-path.js'
import { writeFileInDir } from '../../../utils/file-writer.js'
import { logCommandInfoAndTime } from '../../../middleware/log-command-info-and-time.js'
import { isDeployCodegen } from '../../../utils/is-deploy-codegen.js'
import { serializeAttentionFunctions } from './serialize-attention-functions.js'
import { serializeAttentionSchemas } from './serialize-attention-schemas.js'
import { siblingSpecifier } from '../cors/pikku-command-cors.js'

export const pikkuAttentionScaffold = pikkuSessionlessFunc<void, boolean>({
  func: async ({ logger, config, variables }) => {
    if (await isDeployCodegen(variables)) {
      return false
    }

    const { attentionFunctionsFile, attentionSchemasFile } = config
    if (
      !config.scaffold?.attention ||
      !attentionFunctionsFile ||
      !attentionSchemasFile
    ) {
      return false
    }

    await writeFileInDir(
      logger,
      attentionSchemasFile,
      serializeAttentionSchemas()
    )
    await writeFileInDir(
      logger,
      attentionFunctionsFile,
      serializeAttentionFunctions(
        (name) => getLeafImportPath(attentionFunctionsFile, name, config),
        siblingSpecifier(attentionFunctionsFile, attentionSchemasFile)
      )
    )
    return true
  },
  middleware: [
    logCommandInfoAndTime({
      commandStart: 'Generating attention scaffold',
      commandEnd: 'Generated attention scaffold',
    }),
  ],
})
