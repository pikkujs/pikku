import { pikkuSessionlessFunc } from '#pikku/function'
import { writeFileInDir } from '../../../utils/file-writer.js'
import { logCommandInfoAndTime } from '../../../middleware/log-command-info-and-time.js'
import { isDeployCodegen } from '../../../utils/is-deploy-codegen.js'
import { serializeAttentionVariables } from './serialize-attention-variables.js'

export const pikkuAttentionScaffold = pikkuSessionlessFunc<void, boolean>({
  func: async ({ logger, config, variables }) => {
    if (await isDeployCodegen(variables)) {
      return false
    }

    if (!config.scaffold?.attention || !config.attentionVariablesFile) {
      return false
    }

    await writeFileInDir(
      logger,
      config.attentionVariablesFile,
      serializeAttentionVariables()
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
