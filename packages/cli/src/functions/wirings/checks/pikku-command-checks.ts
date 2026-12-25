import { rm } from 'node:fs/promises'
import { ErrorCode } from '@pikku/inspector'
import { pikkuSessionlessFunc } from '#pikku/function'
import { logCommandInfoAndTime } from '../../../middleware/log-command-info-and-time.js'
import { writeFileInDir } from '../../../utils/file-writer.js'
import { findProjectChecks } from './read-checks.js'

/**
 * Lists the project's checks for `pikku validate`. Data only: nothing the app
 * loads names a check, so none is ever part of what is deployed.
 */
export const pikkuChecks = pikkuSessionlessFunc<void, void>({
  func: async ({ logger, config }) => {
    const { found, problems } = await findProjectChecks(config)
    for (const { message, file } of problems) {
      logger.critical(ErrorCode.INVALID_VALUE, `${message} (${file})`)
    }
    if (problems.length > 0) return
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
      `export { pikkuCheck, projectMeta, runCheck } from '@pikku/core/check'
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
