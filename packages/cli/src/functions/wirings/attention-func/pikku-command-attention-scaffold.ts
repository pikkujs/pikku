import { pikkuSessionlessFunc } from '#pikku/function'
import { getLeafImportPath } from '../../../utils/leaf-import-path.js'
import { writeFileInDir } from '../../../utils/file-writer.js'
import { logCommandInfoAndTime } from '../../../middleware/log-command-info-and-time.js'
import { isDeployCodegen } from '../../../utils/is-deploy-codegen.js'
import { siblingSpecifier } from '../cors/pikku-command-cors.js'
import {
  findProjectAttentionFuncs,
  installedAttentionCalls,
  type AttentionCall,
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
    // The app's own first: a widget is declared once, so the first one runs it.
    const byWidget = new Map<string, AttentionCall>()
    for (const call of [
      ...found.map(({ widget, every, timeout, exportedName }) => ({
        widget,
        every,
        timeout,
        rpcName: exportedName,
      })),
      ...(await installedAttentionCalls(
        config.rootDir,
        rpc.wireAddonDeclarations,
        config.attentionFuncMetaJsonFile
      )),
    ]) {
      if (!byWidget.has(call.widget)) byWidget.set(call.widget, call)
    }
    const calls = [...byWidget.values()].sort((a, b) =>
      a.widget.localeCompare(b.widget)
    )
    const widgets = calls.map((call) => call.widget)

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
        siblingSpecifier(attentionFunctionsFile, attentionSchemasFile),
        calls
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
