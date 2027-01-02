import { pikkuWorkflowFunc } from '#pikku/workflow/pikku-workflow-types.gen.js'

export const allWorkflow = pikkuWorkflowFunc<void, void>({
  title: 'Pikku All',
  auth: false,
  func: async ({}, _data, { workflow }) => {
    await workflow.do('Preflight', 'pikkuAllPreflight', null, { retries: 0 })
    const plan = await workflow.do('Plan', 'pikkuAllPlan', null)

    // A root project's packages are generated first: the main package's `#pikku`
    // imports need its own pass.
    if (plan.hasPackages) {
      await workflow.do('Packages', 'pikkuAllPackages', null)
    }

    // Before the first inspection: codegen imports the remote addons' types
    // from their SDKs, and the inspector refuses an SDK that does not match
    // pikku-addons.lock. A sync that cannot reach the registry is reported and
    // left to that check (PKU338), so an offline build with a matching lock
    // still runs.
    await workflow.do('Sync remote addon SDKs', 'pikkuAllSyncAddons', null)

    const bootstrap = await workflow.do(
      'Probe bootstrap',
      'pikkuAllProbeBootstrap',
      null
    )
    await workflow.do('DB types', 'pikkuAllDbTypes', null, { retries: 0 })

    await workflow.do(
      'Compile project sources',
      'pikkuCompilers',
      {
        phase: 'beforeInspection',
      },
      { retries: 0 }
    )

    const allImports: string[] = []

    if (bootstrap.needsBootstrap) {
      await workflow.do('Bootstrap inspect', 'pikkuAllInspect', {
        setupOnly: true,
        bootstrapMode: true,
      })
      // All before the function types: the function leaf imports ScopeId and
      // FeatureFlagName from these, so any later import of '#pikku/function' —
      // the inspector reading a project's zod schemas, for one — fails until
      // they exist.
      await workflow.do(
        'Bootstrap scope definition types',
        'pikkuScopeDefinitionTypes',
        null
      )
      await workflow.do('Bootstrap error types', 'pikkuErrorTypes', null)
      await workflow.do('Bootstrap scopes', 'pikkuScopes', { bootstrap: true })
      await workflow.do('Bootstrap roles', 'pikkuRoles', { bootstrap: true })
      await workflow.do('Bootstrap flags', 'pikkuFlags', { bootstrap: true })
      await workflow.do('Bootstrap virtual users', 'pikkuVirtualUsers', {
        bootstrap: true,
      })
      await workflow.do(
        'Bootstrap function types split',
        'pikkuFunctionTypesSplit',
        { bootstrap: true }
      )
      // Pre-write a stub auth.types.ts (if the project uses better-auth) so the
      // pikkuBetterAuth re-export resolves before any user file is imported.
      await workflow.do('Bootstrap auth types', 'pikkuAuth', {
        bootstrap: true,
      })
      await workflow.do('Bootstrap addon types', 'pikkuAddonTypes', {
        bootstrap: true,
      })
      await Promise.all([
        workflow.do('Bootstrap HTTP types', 'pikkuHTTPTypes', null),
        workflow.do('Bootstrap channel types', 'pikkuChannelTypes', null),
        workflow.do('Bootstrap workflow', 'pikkuWorkflow', {
          bootstrap: true,
        }),
        workflow.do('Bootstrap Trigger types', 'pikkuTriggerTypes', {
          bootstrap: true,
        }),
        workflow.do('Bootstrap MCP types', 'pikkuMCPTypes', null),
        workflow.do('Bootstrap AI agent types', 'pikkuAgentTypes', null),
        workflow.do('Bootstrap attention types', 'pikkuAttentionTypes', null),
        workflow.do('Bootstrap check types', 'pikkuCheckTypes', null),
      ])
      if (!plan.addon) {
        await Promise.all([
          workflow.do('Bootstrap scheduler types', 'pikkuSchedulerTypes', null),
          workflow.do('Bootstrap queue types', 'pikkuQueueTypes', null),
          workflow.do('Bootstrap messaging types', 'pikkuMessagingTypes', {
            bootstrap: true,
          }),
        ])
      }
      await workflow.do(
        'Bootstrap Secret definition types',
        'pikkuSecretDefinitionTypes',
        null
      )
      await workflow.do(
        'Bootstrap Key pair definition types',
        'pikkuKeyPairDefinitionTypes',
        null
      )
      await workflow.do(
        'Bootstrap Variable definition types',
        'pikkuVariableDefinitionTypes',
        null
      )
      await workflow.do('Bootstrap caches', 'pikkuCaches', { bootstrap: true })
      await workflow.do('Bootstrap CLI types', 'pikkuCLITypes', {
        bootstrap: true,
      })
      // Before the re-inspect, not after: the inspector builds its own TS
      // program, and every user file reaches the wirings through
      // `#pikku/<leaf>`. Without the indexes those specifiers do not resolve,
      // and an unresolved factory leaves the function's input silently `any`.
      await workflow.do(
        'Bootstrap leaf subpath entries',
        'pikkuLeafIndexes',
        null
      )
      await workflow.do('Bootstrap re-inspect', 'pikkuAllInspect', {
        refresh: true,
        setupOnly: true,
      })
    }

    const scaffolds = await workflow.do(
      'Probe scaffolds',
      'pikkuAllProbeScaffolds',
      null
    )

    // One literal call per generator: the inspector reads the rpc name of
    // every step (PKU943), so it cannot be a loop variable.
    for (const generator of scaffolds.missingScaffolds) {
      switch (generator) {
        case 'pikkuFlowWirings':
          await workflow.do(
            'Scaffold pikkuFlowWirings',
            'pikkuFlowWirings',
            null
          )
          break
        case 'pikkuPublicRPC':
          await workflow.do('Scaffold pikkuPublicRPC', 'pikkuPublicRPC', null)
          break
        case 'pikkuAnalytics':
          await workflow.do('Scaffold pikkuAnalytics', 'pikkuAnalytics', null)
          break
        case 'pikkuCors':
          await workflow.do('Scaffold pikkuCors', 'pikkuCors', null)
          break
        case 'pikkuAttentionScaffold':
          await workflow.do(
            'Scaffold pikkuAttentionScaffold',
            'pikkuAttentionScaffold',
            null
          )
          break
        case 'pikkuFeatureFlagsScaffold':
          await workflow.do(
            'Scaffold pikkuFeatureFlagsScaffold',
            'pikkuFeatureFlagsScaffold',
            null
          )
          break
        case 'pikkuOtlpRunsScaffold':
          await workflow.do(
            'Scaffold pikkuOtlpRunsScaffold',
            'pikkuOtlpRunsScaffold',
            null
          )
          break
        case 'pikkuAdminFunctions':
          await workflow.do(
            'Scaffold pikkuAdminFunctions',
            'pikkuAdminFunctions',
            null
          )
          break
        case 'pikkuVirtualUserFunctions':
          await workflow.do(
            'Scaffold pikkuVirtualUserFunctions',
            'pikkuVirtualUserFunctions',
            null
          )
          break
        case 'pikkuPublicAgent':
          await workflow.do(
            'Scaffold pikkuPublicAgent',
            'pikkuPublicAgent',
            null
          )
          break
        case 'pikkuEventsScaffold':
          await workflow.do(
            'Scaffold pikkuEventsScaffold',
            'pikkuEventsScaffold',
            null
          )
          break
      }
    }

    // Before the leaf indexes, because an index only re-exports entry files that
    // exist when it is written. These three are pure — they read `config` and
    // nothing else — so nothing holds them back to the inspected pass below, and
    // running them there would leave the first run after an upgrade with a
    // `#pikku/secrets` that resolves but is missing `defineSecret`.
    await Promise.all([
      workflow.do(
        'Secret definition types',
        'pikkuSecretDefinitionTypes',
        null
      ),
      workflow.do(
        'Key pair definition types',
        'pikkuKeyPairDefinitionTypes',
        null
      ),
      workflow.do('Scope definition types', 'pikkuScopeDefinitionTypes', null),
      workflow.do(
        'Analytics definition types',
        'pikkuAnalyticsDefinitionTypes',
        null
      ),
      workflow.do(
        'Variable definition types',
        'pikkuVariableDefinitionTypes',
        null
      ),
      workflow.do('Utils types', 'pikkuUtilsTypes', null),
    ])

    await workflow.do('Function types split', 'pikkuFunctionTypesSplit', {})
    await workflow.do('Leaf subpath entries', 'pikkuLeafIndexes', null)

    if (plan.hasCollection) {
      await workflow.do('collection checks', 'pikkuCollectionChecks', null)
    }

    if (
      !scaffolds.functionTypesFileExists ||
      scaffolds.missingScaffolds.length > 0
    ) {
      await workflow.do('Re-inspect after types', 'pikkuAllInspect', {
        refresh: true,
        reason: 'Type file or scaffolds first created, inspecting again...',
      })
    }

    // Type generators are independent of each other. These write the
    // addon-safe subset of their leaf when the project is an addon, so they
    // run either way. Skipping them for an addon only meant the bootstrap
    // pass's copy was never rewritten, and an addon generated by an older CLI
    // kept wiring leaves that no longer compiled against the current function
    // leaf.
    await Promise.all([
      workflow.do('Trigger types', 'pikkuTriggerTypes', {}),
      workflow.do('AI agent types', 'pikkuAgentTypes', null),
      workflow.do('Attention types', 'pikkuAttentionTypes', null),
      workflow.do('Check types', 'pikkuCheckTypes', null),
      workflow.do('Checks', 'pikkuChecks', null),
      workflow.do('HTTP types', 'pikkuHTTPTypes', null),
      workflow.do('Channel types', 'pikkuChannelTypes', null),
      workflow.do('MCP types', 'pikkuMCPTypes', null),
    ])
    if (!plan.addon) {
      await Promise.all([
        workflow.do('Messaging types', 'pikkuMessagingTypes', {}),
        workflow.do('Scheduler types', 'pikkuSchedulerTypes', null),
        workflow.do('Queue types', 'pikkuQueueTypes', null),
      ])
    }
    await workflow.do('CLI types', 'pikkuCLITypes', {})

    const [middleware, permissions] = await Promise.all([
      workflow.do('Middleware', 'pikkuMiddleware', null),
      workflow.do('Permissions', 'pikkuPermissions', null),
    ])
    if (middleware) {
      allImports.push(plan.files.middleware)
    }
    if (permissions) {
      allImports.push(plan.files.permissions)
    }

    await workflow.do('Services', 'pikkuServices', null)

    const hasPackageFactories = await workflow.do(
      'Package',
      'pikkuPackage',
      null
    )
    if (hasPackageFactories) {
      allImports.push(plan.files.package)
    }

    const [hasInternalRPCs, agents, scorers, _harness] = await Promise.all([
      workflow.do('RPC', 'pikkuRPC', null),
      workflow.do('AI agent', 'pikkuAgent', null),
      workflow.do('AI scorer', 'pikkuAgentScorer', null),
      // Not imported by the app: a harness engine reads it.
      workflow.do('Harness', 'pikkuHarnessMeta', null),
    ])

    allImports.push(plan.files.modelAliases)

    if (agents.hasMeta) {
      allImports.push(plan.files.agentWiringMeta)
    }
    if (agents.hasAgents) {
      allImports.push(plan.files.agentWirings)
    }

    if (agents.hasAgents && plan.scaffoldAgent) {
      await workflow.do('Public agent scaffold', 'pikkuPublicAgent', null)
    }

    if (scorers) {
      allImports.push(plan.files.scorerWiringMeta)
      allImports.push(plan.files.scorerWirings)
    }

    const attentionFuncs = await workflow.do(
      'Attention funcs',
      'pikkuAttentionFuncs',
      null
    )
    if (attentionFuncs) {
      allImports.push(plan.files.attentionFuncMeta)
      allImports.push(plan.files.attentionFuncWirings)
    }

    // Scaffold and definition generators are all independent
    await Promise.all([
      workflow.do('Flow wirings', 'pikkuFlowWirings', null),
      workflow.do('Public RPC', 'pikkuPublicRPC', null),
      workflow.do('CORS scaffold', 'pikkuCors', null),
      workflow.do('Attention scaffold', 'pikkuAttentionScaffold', null),
      workflow.do('Analytics ingest', 'pikkuAnalytics', null),
      workflow.do('Feature flag wire', 'pikkuFeatureFlagsScaffold', null),
      workflow.do('Live runs scaffold', 'pikkuOtlpRunsScaffold', null),
      workflow.do('Admin functions', 'pikkuAdminFunctions', null),
      workflow.do('Virtual user functions', 'pikkuVirtualUserFunctions', null),
      workflow.do('Events scaffold', 'pikkuEventsScaffold', null),
      workflow.do('Error types', 'pikkuErrorTypes', null),
      workflow.do('Auth', 'pikkuAuth', {}),
      workflow.do('Secrets', 'pikkuSecrets', null),
      workflow.do('Credentials', 'pikkuCredentials', null),
      workflow.do('Key pairs', 'pikkuKeyPairs', null),
      workflow.do('Scopes', 'pikkuScopes', {}),
      workflow.do('Roles', 'pikkuRoles', {}),
      workflow.do('Flags', 'pikkuFlags', {}),
      workflow.do('VirtualUsers', 'pikkuVirtualUsers', {}),
      workflow.do('Variables', 'pikkuVariables', null),
      workflow.do('Caches', 'pikkuCaches', {}),
      workflow.do('Atomic functions', 'pikkuAtomicFunctions', null),
      workflow.do('Outgoing webhooks', 'pikkuOutgoingWebhooks', null),
      workflow.do('Addon types', 'pikkuAddonTypes', {}),
      workflow.do('Screens', 'pikkuScreens', null),
    ])

    if (hasInternalRPCs) {
      allImports.push(plan.files.rpcInternalWiringMeta)
    }

    // Unconditional, like the model aliases: pikkuAnalytics always writes it,
    // and a bundle that lost it fails to build rather than dropping events.
    if (!plan.addon) {
      allImports.push(plan.files.analyticsMeta)
    }

    if (agents.hasAgents || !plan.addon) {
      await workflow.do('Re-inspect after agents', 'pikkuAllInspect', {
        refresh: true,
      })
      // A scaffold written in this very run can declare scopes, or install an
      // addon that does (admin). Without this a first build leaves them out, and
      // granting one then breaks on a scope the app never synced.
      await Promise.all([
        workflow.do('Scopes (post-scaffold)', 'pikkuScopes', {}),
        workflow.do('Roles (post-scaffold)', 'pikkuRoles', {}),
      ])
    }

    // pikkuAuth generates auth-secrets.gen.ts (full of defineSecret calls) inside
    // the Promise.all above, but pikkuSecrets runs concurrently from the
    // inspector state as it was before it wrote anything. Re-run secret/credential/
    // variable codegen now so those freshly-generated files — just picked up by
    // Re-inspect above — are reflected in pikku-secrets-meta.gen.json. Without
    // this the declaration only lands on a second `pikku` run, and a cold
    // project deploys without ever being asked for the value.
    //
    // Middleware is in the same boat and fails far louder: pikkuAuth writes
    // auth-middleware.gen.ts, whose top-level addGlobalMiddleware registers the
    // better-auth session bridge. The Middleware pass above ran before that file
    // existed, so pikku-middleware.gen.ts — the only thing that side-effect
    // imports it — leaves it out, and a first-ever build ships with NO session
    // middleware at all: every session-requiring function answers
    // 'Authentication required' however the caller authenticated. It corrects
    // itself on the next run, which is why it only ever bites a clean checkout
    // (a CI deploy that wipes generated scaffolds, most of all).
    const afterScaffold = await workflow.do(
      'Probe after scaffold',
      'pikkuAllProbeAfterScaffold',
      null
    )
    let middlewareAfterScaffold = false
    if (afterScaffold.rerunDefinitions) {
      const [_secrets, _credentials, _variables, middlewareRerun] =
        await Promise.all([
          workflow.do('Secrets (post-scaffold)', 'pikkuSecrets', null),
          workflow.do('Credentials (post-scaffold)', 'pikkuCredentials', null),
          workflow.do('Variables (post-scaffold)', 'pikkuVariables', null),
          workflow.do('Middleware (post-scaffold)', 'pikkuMiddleware', null),
        ])
      middlewareAfterScaffold = middlewareRerun
    }
    if (
      middlewareAfterScaffold &&
      !allImports.includes(plan.files.middleware)
    ) {
      allImports.push(plan.files.middleware)
    }

    // The function types were written from the setup-only inspection, which
    // never visits `defineCredential`, so they fell back to an untyped
    // CredentialsMap. Now that the credentials leaf exists, point them at it.
    if (afterScaffold.credentialsTyped) {
      await workflow.do(
        'Function types (credentials)',
        'pikkuFunctionTypesSplit',
        {}
      )
    }

    // The generated credentials file registers the project's own credential
    // meta into pikku state, which is what lets `wire.getCredential` resolve a
    // credential the app declares rather than one an addon brought with it.
    if (afterScaffold.credentialsWired) {
      allImports.push(plan.files.credentials)
    }

    const schemas = await workflow.do('Schemas', 'pikkuSchemas', null)
    if (schemas) {
      allImports.push(plan.files.schemaRegister)
    }

    const rpcMap = await workflow.do(
      'Probe RPC internal map',
      'pikkuAllProbeRpcInternalMap',
      null
    )

    const [_internalMap, _exposedMap, _remoteMap, workflows] =
      await Promise.all([
        workflow.do('RPC internal map', 'pikkuRPCInternalMap', null),
        workflow.do('RPC exposed map', 'pikkuRPCExposedMap', null),
        workflow.do('RPC remote map', 'pikkuRPCRemoteMap', null),
        workflow.do('Workflow', 'pikkuWorkflow', {}),
      ])

    await workflow.do(
      'Addon dependency versions',
      'pikkuAllAddonDependencyVersions',
      null
    )

    let meshRPC = false
    let webhook = false
    let webhookSources = false
    let remoteJobs = false
    let workflowRoutes = false
    if (!plan.addon) {
      meshRPC = await workflow.do('Mesh RPC', 'pikkuMeshRPC', null)
      webhook = await workflow.do('Webhook', 'pikkuWebhook', null)
      webhookSources = await workflow.do(
        'Webhook sources',
        'pikkuWebhookSources',
        null
      )
      remoteJobs = await workflow.do('Remote jobs', 'pikkuRemoteJobs', null)
    }
    if (!plan.addon && workflows) {
      workflowRoutes = await workflow.do(
        'Workflow routes',
        'pikkuWorkflowRoutes',
        null
      )
    }

    const unresolved = await workflow.do(
      'Probe unresolved schemas',
      'pikkuAllProbeUnresolvedSchemas',
      { hadRPCInternalMap: rpcMap.hadRPCInternalMap }
    )

    let regeneratedSchemas = false
    if (
      workflows ||
      meshRPC ||
      webhook ||
      webhookSources ||
      remoteJobs ||
      workflowRoutes ||
      unresolved.unresolvedSchemas
    ) {
      await workflow.do('Re-inspect after workflows', 'pikkuAllInspect', {
        refresh: true,
      })
      regeneratedSchemas = await workflow.do(
        'Re-generate schemas',
        'pikkuSchemas',
        null
      )
    }
    if (regeneratedSchemas && !schemas) {
      allImports.push(plan.files.schemaRegister)
    }

    let http = false
    let scheduler = false
    let triggers = false
    if (!plan.addon) {
      const [httpGenerated, schedulerGenerated, triggersGenerated] =
        await Promise.all([
          workflow.do('HTTP', 'pikkuCommandHTTP', null),
          workflow.do('Scheduler', 'pikkuScheduler', null),
          workflow.do('Trigger', 'pikkuTrigger', null),
        ])
      http = httpGenerated
      scheduler = schedulerGenerated
      triggers = triggersGenerated
    }

    if (http) {
      await Promise.all([
        workflow.do('HTTP map', 'pikkuHTTPMap', null),
        workflow.do('Fetch', 'pikkuFetch', null),
        workflow.do('RPC client', 'pikkuRPCClient', null),
        workflow.do('React query', 'pikkuReactQuery', null),
        workflow.do('Product hooks', 'pikkuProduct', null),
        workflow.do('TanStack Start', 'pikkuTanStackStart', null),
        workflow.do('Realtime client', 'pikkuRealtime', null),
      ])
      allImports.push(plan.files.httpWiringMeta)
      allImports.push(plan.files.httpWirings)
    }

    if (scheduler) {
      allImports.push(plan.files.schedulersWiringMeta)
      allImports.push(plan.files.schedulersWiring)
    }

    if (triggers) {
      allImports.push(plan.files.triggersWiringMeta)
      allImports.push(plan.files.triggerSourcesMeta)
      allImports.push(plan.files.webhookSourcesMeta)
      allImports.push(plan.files.triggersWiring)
    }

    if (plan.addon) {
      await Promise.all([
        workflow.do('Addon HTTP', 'pikkuCommandHTTP', null),
        workflow.do('Addon channels', 'pikkuCommandChannels', null),
        workflow.do('Addon CLI', 'pikkuCLI', null),
        workflow.do('Addon webhook sources', 'pikkuWebhookSources', null),
      ])
      await workflow.do(
        'Addon declarations',
        'pikkuAllAddonDeclarations',
        null,
        {
          retries: 0,
        }
      )
    }

    const hasFunctionRegistrations = await workflow.do(
      'Functions',
      'pikkuFunctions',
      null
    )
    allImports.push(plan.files.functionsMeta)
    if (hasFunctionRegistrations) {
      allImports.push(plan.files.functions)
    }

    if (workflows) {
      allImports.push(plan.files.workflowsWiring)
    }

    let queues = false
    let channels = false
    let messaging = false
    let mcp = false
    let cli = false
    if (!plan.addon) {
      const [
        queuesGenerated,
        channelsGenerated,
        messagingGenerated,
        mcpGenerated,
        cliGenerated,
      ] = await Promise.all([
        workflow.do('Queue', 'pikkuCommandQueue', null),
        workflow.do('Channels', 'pikkuCommandChannels', null),
        workflow.do('Messaging', 'pikkuMessaging', null),
        workflow.do('MCP', 'pikkuMCP', null),
        workflow.do('CLI', 'pikkuCLI', null),
      ])
      queues = queuesGenerated
      channels = channelsGenerated
      messaging = messagingGenerated
      mcp = mcpGenerated
      cli = cliGenerated
    }

    if (queues) {
      await Promise.all([
        workflow.do('Queue map', 'pikkuCommandQueueMap', null),
        workflow.do('Queue service', 'pikkuQueueService', null),
      ])
      allImports.push(plan.files.queueWorkersWiringMeta)
      allImports.push(plan.files.queueWorkersWiring)
    }

    if (channels) {
      await Promise.all([
        workflow.do('Channels map', 'pikkuChannelsMap', null),
        workflow.do('WebSocket typed', 'pikkuWebSocketTyped', null),
      ])
      allImports.push(plan.files.channelsWiringMeta)
      allImports.push(plan.files.channelsWiring)
    }

    if (messaging) {
      allImports.push(plan.files.messagingWiringMeta)
      allImports.push(plan.files.messagingWiring)
    }

    if (!plan.addon) {
      await workflow.do('MCP JSON', 'pikkuMCPJSON', null)
    }
    if (mcp) {
      allImports.push(plan.files.mcpWiringsMeta)
      allImports.push(plan.files.mcpWirings)
    }

    let cliChannelGenerated = false
    if (cli) {
      cliChannelGenerated = await workflow.do(
        'CLI entry',
        'pikkuCLIEntry',
        null
      )
      allImports.push(plan.files.cliWiringMeta)
      allImports.push(plan.files.cliWirings)
    }

    let cliChannels = false
    if (cliChannelGenerated) {
      await workflow.do('Re-inspect after CLI channel', 'pikkuAllInspect', {
        refresh: true,
      })
      cliChannels = await workflow.do(
        'Channels after CLI',
        'pikkuCommandChannels',
        null
      )
      await workflow.do('Functions after CLI', 'pikkuFunctions', null)
      await workflow.do('Schemas after CLI', 'pikkuSchemas', null)
    }

    if (cliChannels) {
      await workflow.do('Channels map after CLI', 'pikkuChannelsMap', null)
    }
    if (cliChannels && !channels) {
      allImports.push(plan.files.channelsWiringMeta)
      allImports.push(plan.files.channelsWiring)
    }

    await workflow.do('Nodes meta', 'pikkuNodesMeta', null)
    await workflow.do('Translated meta', 'pikkuMetaI18n', null, {
      retries: 0,
    })

    if (plan.next) {
      await workflow.do('Next.js', 'pikkuNext', null)
    }

    if (plan.openAPI) {
      await workflow.do('OpenAPI re-inspect', 'pikkuAllInspect', {
        refresh: true,
        reason:
          'OpenAPI requires a reinspection to pickup new generated types..',
      })
      await workflow.do('OpenAPI', 'pikkuOpenAPI', null)
    }

    await workflow.do('Versions update', 'pikkuVersionsUpdate', null)

    // An addon's types-only SDK, from the maps and meta written above, at the
    // package.json version. `pikku versions check` gates a contract change.
    if (plan.addon) {
      await workflow.do('Addon SDK', 'pikkuAddonSdk', null)
    }

    if (plan.backendSdk) {
      await workflow.do('Backend SDK', 'pikkuAllBackendSdk', null)
    }

    // Last, because a leaf index only exists for an entry file that was
    // actually generated — that absence is what makes `#pikku/http` fail to
    // resolve in an addon rather than resolve to a module missing the export.
    await workflow.do('Final leaf subpath entries', 'pikkuLeafIndexes', null)

    await workflow.do('Primitive declarations', 'pikkuAllPrimitives', null)
    const unresolvedTypes = await workflow.do(
      'Probe unresolved types',
      'pikkuAllProbeUnresolvedTypes',
      null
    )
    if (unresolvedTypes) {
      await workflow.do('Re-inspect with all types', 'pikkuAllInspect', {
        refresh: true,
      })
      await workflow.do('Functions with all types', 'pikkuFunctions', null)
      await workflow.do('Schemas with all types', 'pikkuSchemas', null)
    }

    await workflow.do('Project structure', 'pikkuAllStructureChecks', null)

    await workflow.do('Surface usage', 'pikkuAllSurfaceUsage', null)
    await workflow.do(
      'Disabled and unused functions',
      'pikkuAllDisabledAndUnused',
      null
    )

    await workflow.do('Bootstrap', 'pikkuBootstrap', {
      allImports: allImports,
    })
    if (plan.addon) {
      // It is bundled from the bootstrap, as an app would load the addon.
      await workflow.do('Sealed connector', 'pikkuSealedConnector', null)
    }
    await workflow.do(
      'Compile from metadata',
      'pikkuCompilers',
      {
        phase: 'afterInspection',
      },
      { retries: 0 }
    )
    await workflow.do('Summary', 'pikkuSummary', null)

    if (plan.typecheck) {
      await workflow.do('Type check', 'pikkuAllTypecheck', null, {
        retries: 0,
      })
    }

    if (plan.backends) {
      await workflow.do('Backends', 'pikkuAllBackends', null, { retries: 0 })
    }
  },
})
