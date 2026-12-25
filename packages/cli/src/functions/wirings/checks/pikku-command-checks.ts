import { rm } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { ErrorCode } from '@pikku/inspector'
import { pikkuSessionlessFunc } from '#pikku/function'
import { logCommandInfoAndTime } from '../../../middleware/log-command-info-and-time.js'
import { writeFileInDir } from '../../../utils/file-writer.js'
import {
  CHECK_ADDONS_FILE,
  findProjectChecks,
  installedChecks,
  type CheckAddons,
} from './read-checks.js'

/**
 * Lists the project's checks, and those of the add-ons it wires, for
 * `pikku validate`. Data only: nothing the app
 * loads names a check, so none is ever part of what is deployed.
 */
export const pikkuChecks = pikkuSessionlessFunc<void, void>({
  func: async ({ logger, config, getInspectorState }) => {
    const { found, problems } = await findProjectChecks(config)
    for (const { message, file } of problems) {
      logger.critical(ErrorCode.INVALID_VALUE, `${message} (${file})`)
    }
    if (problems.length > 0) return
    // An add-on lists only its own: the app that wires it runs them.
    const addons: CheckAddons = []
    if (!config.addon) {
      const { rpc } = await getInspectorState()
      for (const [name, declaration] of rpc.wireAddonDeclarations) {
        if (declaration.remote) continue
        const file =
          declaration.file && relative(config.configDir, declaration.file)
        addons.push([name, { package: declaration.package, file }])
      }
      Object.assign(
        found,
        await installedChecks(
          config,
          rpc.wireAddonDeclarations,
          (name, packageName) =>
            logger.warn(
              `Checks that the add-on '${name}' ships will not run: ${packageName} is not installed.`
            )
        )
      )
    }
    const addonsFile = join(config.outDir, CHECK_ADDONS_FILE)
    if (addons.length === 0) {
      await rm(addonsFile, { force: true })
    } else {
      await writeFileInDir(logger, addonsFile, JSON.stringify(addons, null, 2))
    }
    if (Object.keys(found).length === 0) {
      await rm(config.checksMetaJsonFile, { force: true })
      return
    }
    await writeFileInDir(
      logger,
      config.checksMetaJsonFile,
      JSON.stringify(found, null, 2)
    )
  },
  middleware: [
    logCommandInfoAndTime({
      commandStart: 'Finding checks',
      commandEnd: 'Found checks',
    }),
  ],
})

/** `#pikku/check`. */
export const pikkuCheckTypes = pikkuSessionlessFunc<void, void>({
  func: async ({ logger, config }) => {
    await writeFileInDir(
      logger,
      config.checkTypesFile,
      `export { pikkuCheck } from '@pikku/core/check'
export type {
  CheckData,
  CheckFiles,
  CheckFinding,
  CheckServices,
  CheckWire,
  PikkuCheck,
} from '@pikku/core/check'
`
    )
  },
  middleware: [
    logCommandInfoAndTime({
      commandStart: 'Creating check types',
      commandEnd: 'Created check types',
    }),
  ],
})
