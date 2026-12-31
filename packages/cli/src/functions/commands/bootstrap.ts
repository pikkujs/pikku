import { pikkuVoidFunc } from '#pikku/function'
import {
  rootPackagePasses,
  runPikkuPackagePasses,
} from '../../utils/package-passes.js'

export const bootstrap = pikkuVoidFunc({
  remote: true,
  func: async ({ logger, config, getInspectorState }, _data, { rpc }) => {
    await runPikkuPackagePasses(
      rootPackagePasses(config),
      (pkg) => logger.info(`• pikku bootstrap in ${pkg.entry}`),
      'bootstrap'
    )

    await getInspectorState(false, true, true)

    await rpc.invoke('pikkuErrorTypes')

    // Before function types: they import ScopeId from the scopes codegen.
    await rpc.invoke('pikkuScopes', { bootstrap: true })
    // Before function types too: virtual users import SystemRoleName.
    await rpc.invoke('pikkuRoles', { bootstrap: true })
    // And before them too: they import FeatureFlagName from the flags codegen.
    await rpc.invoke('pikkuFlags', { bootstrap: true })
    await rpc.invoke('pikkuVirtualUsers', { bootstrap: true })
    await rpc.invoke('pikkuFunctionTypesSplit', { bootstrap: true })
    // Stub auth.types.ts (if better-auth is used) so the pikkuBetterAuth
    // re-export resolves before any user file is imported.
    await rpc.invoke('pikkuAuth', { bootstrap: true })
    await rpc.invoke('pikkuHTTPTypes')
    await rpc.invoke('pikkuChannelTypes')
    await rpc.invoke('pikkuSchedulerTypes')
    await rpc.invoke('pikkuQueueTypes')
    await rpc.invoke('pikkuWorkflow', { bootstrap: true })
    await rpc.invoke('pikkuTriggerTypes', { bootstrap: true })
    await rpc.invoke('pikkuMessagingTypes', { bootstrap: true })
    await rpc.invoke('pikkuMCPTypes')
    await rpc.invoke('pikkuAgentTypes')
    await rpc.invoke('pikkuSecretDefinitionTypes')
    await rpc.invoke('pikkuKeyPairDefinitionTypes')
    await rpc.invoke('pikkuVariableDefinitionTypes')
    await rpc.invoke('pikkuCaches', { bootstrap: true })
    await rpc.invoke('pikkuScopeDefinitionTypes')
    await rpc.invoke('pikkuAnalyticsDefinitionTypes')
    await rpc.invoke('pikkuUtilsTypes')
    await rpc.invoke('pikkuCLITypes', { bootstrap: true })
    await rpc.invoke('pikkuLeafIndexes')

    if (logger.hasCriticalErrors()) {
      process.exit(1)
    }
  },
})
