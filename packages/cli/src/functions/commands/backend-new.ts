import { pikkuSessionlessFunc } from '#pikku/function'
import { addBackend } from '../../utils/backend-scaffold.js'

export const pikkuBackendNew = pikkuSessionlessFunc<{ name: string }, void>({
  func: async ({ config, logger }, { name }) => {
    const { created, first, port } = addBackend(config.configDir, name)
    if (!created) {
      logger.info(`Backend ${name} already exists. Nothing changed.`)
      return
    }
    logger.info(`Created backend ${name} on port ${port}.`)
    logger.info(
      first
        ? 'Run bun install, pikku bootstrap, pikku all and pikku db generate. Review the migrations, then run pikku db migrate.'
        : `This backend selects the "${name}" tag. Check backends.${name}.filter before deployment. Run pikku all to generate its SDK.`
    )
  },
})
