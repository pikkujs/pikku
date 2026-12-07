import { pikkuSessionlessFunc } from '#pikku/function'
import { getLeafImportPath } from '../../../utils/leaf-import-path.js'
import { writeFileInDir } from '../../../utils/file-writer.js'
import { logCommandInfoAndTime } from '../../../middleware/log-command-info-and-time.js'
import { isDeployCodegen } from '../../../utils/is-deploy-codegen.js'
import { siblingSpecifier } from '../cors/pikku-command-cors.js'
import {
  findProjectAttentionFuncs,
  installedAttentionWidgets,
} from './find-attention-funcs.js'
import { serializeAttentionFunctions } from './serialize-attention-functions.js'
import { serializeAttentionSchemas } from './serialize-attention-schemas.js'

export const pikkuAttentionScaffold = pikkuSessionlessFunc<void, boolean>({
  func: async ({ logger, config, variables, getInspectorState }) => {
    if (await isDeployCodegen(variables)) {
      return false
    }

    const { rpc } = await getInspectorState()
    const { found } = await findProjectAttentionFuncs(config)
    const widgets = [
      ...new Set([
        ...found.map((attention) => attention.widget),
        ...(await installedAttentionWidgets(
          config.rootDir,
          rpc.wireAddonDeclarations.values(),
          config.attentionFuncMetaJsonFile
        )),
      ]),
    ].sort()

    const { attentionFunctionsFile, attentionSchemasFile } = config
    if (
      !config.scaffold?.attention ||
      !attentionFunctionsFile ||
      !attentionSchemasFile
    ) {
      // An addon only declares attention funcs; the app that wires it runs them.
      if (!config.addon && widgets.length > 0) {
        logger.warn(
          `Attention funcs for ${widgets.join(', ')} will never run: set "scaffold": { "attention": true } in pikku.config.json to generate the timer that refreshes them.`
        )
      }
      return false
    }

    await writeFileInDir(
      logger,
      attentionSchemasFile,
      serializeAttentionSchemas(widgets)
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
