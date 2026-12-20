import { pikkuSessionlessFunc } from '#pikku/function'
import { ErrorCode } from '@pikku/inspector'
import { writeFileInDir } from '../../../utils/file-writer.js'
import { logCommandInfoAndTime } from '../../../middleware/log-command-info-and-time.js'
import { serializeWorkflowTypes } from './serialize-workflow-types.js'
import {
  serializeProjectScenarioTypes,
  serializeScenarioStubTypes,
} from './serialize-scenario-types.js'
import {
  projectVirtualUserEnvironments,
  serializeVirtualUsers,
} from './serialize-virtual-users.js'
import { resolveVirtualUsers } from '../../../utils/resolve-virtual-users.js'
import { serializeWorkflowRegistration } from './serialize-workflow-registration.js'
import { serializeWorkflowMap } from './serialize-workflow-map.js'
import { writeCustomTypesFile } from '../../../utils/custom-types-file.js'
import { serializeScenarioStepMap } from './serialize-scenario-step-map.js'
import { serializeWorkflowBootstrapMap } from './serialize-workflow-bootstrap-map.js'
import { serializeWorkflowMeta } from './serialize-workflow-meta.js'
import {
  collectApprovalSchemas,
  serializeWorkflowApprovalSchemas,
} from './serialize-workflow-approval-schemas.js'
import {
  declaresScenarios,
  needsFullScenarioBarrel,
  partitionScenarioWorkflows,
} from '../scenarios/scenario-partition.js'
import { serializeScenarioRegistration } from '../scenarios/serialize-scenario-registration.js'
import { buildFeaturesMeta } from '../scenarios/serialize-feature-meta.js'
import { serializeScenarioWorkflowMeta } from '../scenarios/serialize-scenario-meta.js'
import { getFileImportRelativePath } from '../../../utils/file-import-path.js'
import { writeMetaSidecar } from '../../../utils/write-wiring-meta.js'
import { join, dirname } from 'path'
import { withAddonDependencies } from '../../../utils/addon-dependencies.js'
import { rm } from 'fs/promises'

export type WorkflowCommandInput = {
  bootstrap?: boolean
}

export const pikkuWorkflow = pikkuSessionlessFunc<
  WorkflowCommandInput,
  boolean | undefined
>({
  func: async ({ logger, config, getInspectorState }, input) => {
    const bootstrap = input?.bootstrap === true
    const visitState = bootstrap
      ? await getInspectorState(false, true, true)
      : await getInspectorState()
    const {
      workflowsWiringFile,
      workflowsWiringMetaFile,
      workflowMetaDir,
      workflowMapDeclarationFile,
      workflowTypesFile,
      functionTypesFile,
      packageMappings,
      schema,
    } = config
    const { workflows, functions: functionState } = visitState
    const { typesMap } = functionState

    const allWorkflowNames = [
      ...new Set([
        ...Object.keys(workflows.graphMeta),
        ...Object.keys(workflows.meta),
      ]),
    ]
    const hasRelevantWorkflows = allWorkflowNames.length > 0
    const hasWorkflows = hasRelevantWorkflows

    // Scenarios and features are held back from every app-facing artifact: they
    // are only ever run by `pikku scenario run`, and registering them in the app
    // bootstrap drags each scenario's steps — and whatever those import — into a
    // deployed server.
    const { appNames, scenarioNames, appFiles, scenarioFiles } =
      partitionScenarioWorkflows(
        allWorkflowNames,
        workflows.files,
        workflows.graphMeta
      )

    if (hasWorkflows) {
      // A setup-only state has no service aggregation; the inspector still
      // resolves the SingletonServices type's keys into serviceTypes.
      const singletonServices =
        visitState.serviceAggregation.allSingletonServices.length > 0
          ? visitState.serviceAggregation.allSingletonServices
          : (visitState.serviceTypes?.singletonServices ?? [])
      const hasWorkflowState = singletonServices.includes('workflowService')
      if (!hasWorkflowState) {
        logger.critical(
          ErrorCode.WORKFLOW_ORCHESTRATOR_NOT_CONFIGURED,
          'Workflows detected but workflowService service not configured. Please add workflowService to your singleton services'
        )
        throw new Error(
          'WorkflowState service not configured but workflows are defined'
        )
      }
    }

    if (hasWorkflows && workflowMetaDir) {
      const scenarioNameSet = new Set(scenarioNames)
      for (const [name, graphMeta] of Object.entries(workflows.graphMeta)) {
        const metaDir = scenarioNameSet.has(name)
          ? config.scenarioMetaDir
          : workflowMetaDir
        await writeMetaSidecar({
          logger,
          meta: graphMeta,
          metaJsonFile: join(metaDir, `${name}.gen.json`),
          ignoreModifyComment: true,
        })
      }
    }

    // A project generated before scenarios moved out has their meta sitting in
    // workflow/meta, and getWorkflowMeta() reads both directories — leaving it
    // there would serve a stale copy of every scenario forever.
    if (workflowMetaDir) {
      await Promise.all(
        scenarioNames.flatMap((name) =>
          [`${name}.gen.json`, `${name}-verbose.gen.json`].map((file) =>
            rm(join(workflowMetaDir, file), { force: true })
          )
        )
      )
    }

    if (workflowsWiringMetaFile && workflowMetaDir) {
      await writeFileInDir(
        logger,
        workflowsWiringMetaFile,
        serializeWorkflowMeta(
          workflowsWiringMetaFile,
          workflowMetaDir,
          appNames,
          packageMappings,
          schema?.supportsImportAttributes ?? false,
          config.addonName
        )
      )
    }

    await writeFileInDir(
      logger,
      config.scenarioWiringsMetaFile,
      serializeScenarioWorkflowMeta(
        config.scenarioWiringsMetaFile,
        config.scenarioMetaDir,
        getFileImportRelativePath(
          config.scenarioWiringsMetaFile,
          workflowsWiringMetaFile,
          packageMappings
        ),
        scenarioNames,
        packageMappings,
        schema?.supportsImportAttributes ?? false,
        config.addonName
      )
    )

    await writeFileInDir(
      logger,
      config.scenarioWiringsFile,
      serializeScenarioRegistration(
        config.scenarioWiringsFile,
        getFileImportRelativePath(
          config.scenarioWiringsFile,
          config.scenarioWiringsMetaFile,
          packageMappings
        ),
        scenarioFiles,
        workflows.featureFiles,
        packageMappings,
        config.addonName
      )
    )

    const metaImportPath = getFileImportRelativePath(
      workflowsWiringFile,
      workflowsWiringMetaFile,
      packageMappings
    )

    const approvalSchemasFile = join(
      dirname(workflowsWiringFile),
      'workflow-approval-schemas.gen.ts'
    )
    const approvalSchemas = collectApprovalSchemas(workflows.meta, appNames)
    await writeFileInDir(
      logger,
      approvalSchemasFile,
      serializeWorkflowApprovalSchemas(
        approvalSchemasFile,
        config.rootDir,
        approvalSchemas,
        packageMappings,
        config.addonName
      )
    )

    await writeFileInDir(
      logger,
      workflowsWiringFile,
      serializeWorkflowRegistration(
        workflowsWiringFile,
        metaImportPath,
        appNames,
        appFiles,
        workflows.graphFiles,
        packageMappings,
        config.addonName,
        approvalSchemas.size > 0
          ? getFileImportRelativePath(
              workflowsWiringFile,
              approvalSchemasFile,
              packageMappings
            )
          : undefined
      )
    )

    const functionTypesImportPath = getFileImportRelativePath(
      workflowTypesFile,
      functionTypesFile,
      packageMappings
    )
    const rpcMapImportPath = getFileImportRelativePath(
      workflowTypesFile,
      config.rpcInternalMapDeclarationFile,
      packageMappings
    )
    const workflowMapImportPath = getFileImportRelativePath(
      workflowTypesFile,
      workflowMapDeclarationFile,
      packageMappings
    )
    const agentMapImportPath = getFileImportRelativePath(
      workflowTypesFile,
      config.agentMapDeclarationFile,
      packageMappings
    )
    const scopesImportPath = getFileImportRelativePath(
      workflowTypesFile,
      config.scopesFile,
      packageMappings
    )

    await writeFileInDir(
      logger,
      workflowTypesFile,
      serializeWorkflowTypes(
        functionTypesImportPath,
        getFileImportRelativePath(
          workflowTypesFile,
          config.middlewareTypesFile,
          packageMappings
        ),
        getFileImportRelativePath(
          workflowTypesFile,
          config.authGuardsFile,
          packageMappings
        ),
        rpcMapImportPath,
        workflowMapImportPath,
        agentMapImportPath,
        scopesImportPath
      )
    )

    // Scenarios get their own barrel: a scenario is a testing primitive, and
    // mixing it into the workflow barrel meant every project that only ships
    // workflows still imported the whole scenario surface. The barrel imports
    // `@pikku/test`, so a project an inspection found nothing for gets a stub
    // that does not. Bootstrap has not inspected: see needsFullScenarioBarrel.
    await writeFileInDir(
      logger,
      config.scenarioTypesFile,
      needsFullScenarioBarrel(
        declaresScenarios(
          scenarioNames,
          workflows.featureFiles,
          functionState.meta,
          // oxlint-disable-next-line node/no-process-env -- read at a spot with no VariablesService in reach; follow-up to thread one through
          process.env.PIKKU_FULL_SCENARIO_BARREL === '1'
        ),
        bootstrap,
        dirname(config.scenarioTypesFile)
      )
        ? serializeProjectScenarioTypes(config)
        : serializeScenarioStubTypes(
            getFileImportRelativePath(
              config.scenarioTypesFile,
              config.virtualUsersWiringFile,
              packageMappings
            )
          )
    )

    await writeCustomTypesFile(
      logger,
      config.customTypesDeclarationFile,
      packageMappings,
      typesMap
    )

    // Rides the workflow command rather than getting its own codegen node, so
    // it can't drift out of the two hand-maintained ordering lists.
    await writeFileInDir(
      logger,
      config.scenarioStepMapDeclarationFile,
      serializeScenarioStepMap(
        logger,
        config.scenarioStepMapDeclarationFile,
        packageMappings,
        typesMap,
        functionState.meta,
        config.customTypesDeclarationFile
      )
    )

    // Written even when nobody declared a virtual user, so `TypedVirtualUsers` is always
    // a resolvable import for the generated function types.
    const virtualUsers = resolveVirtualUsers(
      visitState.virtualUsers.definitions,
      config.scenarios?.emailDomain
    )
    {
      const agentMapImportPath = getFileImportRelativePath(
        config.virtualUsersWiringFile,
        config.agentMapDeclarationFile,
        packageMappings
      )
      const exposedRpcMapImportPath = getFileImportRelativePath(
        config.virtualUsersWiringFile,
        config.rpcMapDeclarationFile,
        packageMappings
      )
      await writeFileInDir(
        logger,
        config.virtualUsersWiringFile,
        serializeVirtualUsers(
          virtualUsers,
          agentMapImportPath,
          exposedRpcMapImportPath,
          config.environments ?? {}
        )
      )
      // Same reason as the scenario meta above: a project generated before this
      // moved to `scenarios/` still has a copy under `workflow/`, and tsc
      // compiles every file in the output tree whether anything imports it.
      await rm(join(dirname(workflowTypesFile), 'pikku-virtual-users.gen.ts'), {
        force: true,
      })
      // Fixed path getVirtualUsersMeta() reads; kept out of workflow/meta, which
      // getWorkflowMeta() globs as workflows.
      await writeFileInDir(
        logger,
        join(config.outDir, 'workflow', 'virtual-users.gen.json'),
        JSON.stringify(virtualUsers, null, 2)
      )
      // Fixed path getVirtualUserEnvironmentsMeta() reads: the production rule
      // for a run started without the generated module (the admin addon's).
      await writeFileInDir(
        logger,
        join(config.outDir, 'workflow', 'virtual-user-environments.gen.json'),
        JSON.stringify(
          projectVirtualUserEnvironments(config.environments ?? {}),
          null,
          2
        )
      )
    }

    // Fixed path getFeaturesMeta() reads. Written even when empty so the
    // console can tell "no features declared" from "meta not generated yet".
    await writeFileInDir(
      logger,
      join(config.outDir, 'scenarios', 'features.gen.json'),
      JSON.stringify(buildFeaturesMeta(workflows.featureFiles), null, 2)
    )

    await writeFileInDir(
      logger,
      workflowMapDeclarationFile,
      bootstrap
        ? serializeWorkflowBootstrapMap(workflows.meta, workflows.graphMeta)
        : serializeWorkflowMap(
            logger,
            workflowMapDeclarationFile,
            packageMappings,
            typesMap,
            functionState.meta,
            workflows.meta,
            workflows.graphMeta,
            config.customTypesDeclarationFile,
            withAddonDependencies(
              config,
              visitState.rpc?.wireAddonDeclarations
            ),
            config.rootDir
          )
    )

    return hasWorkflows
  },
  middleware: [
    logCommandInfoAndTime({
      commandStart: 'Generating Workflows',
      commandEnd: 'Generated Workflows',
    }),
  ],
})
