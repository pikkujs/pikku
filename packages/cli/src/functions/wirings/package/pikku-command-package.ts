import { existsSync } from 'node:fs'
import { pikkuSessionlessFunc } from '#pikku/function'
import { writeFileInDir } from '../../../utils/file-writer.js'
import { logCommandInfoAndTime } from '../../../middleware/log-command-info-and-time.js'
import { serializeRegistrations } from './serialize-registrations.js'
import { serializePackageFactories } from './serialize-package.js'
import { serializeAddonNamedServices } from '../functions/named-services.js'

export const pikkuPackage = pikkuSessionlessFunc<void, boolean | undefined>({
  func: async ({ logger, config, getInspectorState }) => {
    const { addonName, packageMappings, packageFile } = config

    // Only generate for addon packages
    if (!addonName) {
      logger.debug({
        message:
          'Skipping package factories - not an addon package (addonName not set)',
        type: 'skip',
      })
      return false
    }

    if (!packageFile) {
      logger.debug({
        message: 'Skipping package factories - packageFile not configured',
        type: 'skip',
      })
      return false
    }

    const state = await getInspectorState()
    const { filesAndMethods } = state

    const {
      pikkuConfigFactory,
      singletonServicesFactory,
      wireServicesFactory,
    } = filesAndMethods

    // Build credential metadata for this addon package
    const credentialsMeta: Record<
      string,
      {
        name: string
        displayName: string
        type: 'singleton' | 'wire'
        oauth2?: boolean
      }
    > = {}
    if (state.credentials?.definitions) {
      for (const def of state.credentials.definitions) {
        credentialsMeta[def.name] = {
          name: def.name,
          displayName: def.displayName ?? def.name,
          type: def.type ?? 'singleton',
          oauth2: !!def.oauth2,
        }
      }
    }

    // An addon is self-contained: it reads the secrets it defines with
    // `defineSecret`, and the host lends anything else with `secretGrants`.
    // A read of an undefined secret is denied at runtime and warned about at
    // build time (PKU951).
    const declaredSecrets = new Set<string>()
    for (const definition of state.secrets?.definitions ?? []) {
      declaredSecrets.add(definition.secretId)
      if (definition.oauth2?.tokenSecretId) {
        declaredSecrets.add(definition.oauth2.tokenSecretId)
      }
    }

    const content = serializePackageFactories(
      packageFile,
      addonName,
      pikkuConfigFactory
        ? {
            file: pikkuConfigFactory.file,
            variable: pikkuConfigFactory.variable,
          }
        : undefined,
      singletonServicesFactory
        ? {
            file: singletonServicesFactory.file,
            variable: singletonServicesFactory.variable,
          }
        : undefined,
      wireServicesFactory
        ? {
            file: wireServicesFactory.file,
            variable: wireServicesFactory.variable,
          }
        : undefined,
      packageMappings,
      Object.keys(credentialsMeta).length > 0 ? credentialsMeta : undefined,
      state.addonRequiredParentServices,
      [...declaredSecrets].sort(),
      [...new Set(state.variables.definitions.map((d) => d.variableId))].sort(),
      serializeAddonNamedServices(state, packageFile, packageMappings),
      serializeRegistrations(
        state.primitives,
        addonName,
        state.rootDir,
        packageFile
      )
    )

    if (!content) {
      // An incremental build can retain the previous JS even if the source
      // disappears. Overwrite both on the next compile without a clean.
      if (existsSync(packageFile))
        await writeFileInDir(logger, packageFile, 'export {}\n')
      logger.info({
        message:
          'Skipping package factories - no service factories or declarations found',
        type: 'skip',
      })
      return false
    }

    await writeFileInDir(logger, packageFile, content)
    return true
  },
  middleware: [
    logCommandInfoAndTime({
      commandStart: 'Generating package service factories',
      commandEnd: 'Generated package service factories',
    }),
  ],
})
