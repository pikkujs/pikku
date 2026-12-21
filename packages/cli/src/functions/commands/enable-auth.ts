import { pikkuSessionlessFunc } from '#pikku/function'
import { enableProjectAuth } from '../../utils/enable-project-auth.js'
import { EnableAuthInput } from './enable-auth.schemas.js'

export const enableAuth = pikkuSessionlessFunc({
  input: EnableAuthInput,
  func: async ({ config, logger }, { providers }) => {
    const enabled = await enableProjectAuth(config.configDir, providers)
    logger.info(
      `Better Auth configured for ${enabled.join(', ')}. Public sign-up is disabled. ` +
        `Configure BETTER_AUTH_SECRET${enabled.includes('google') ? ' and GOOGLE_OAUTH (clientId, clientSecret)' : ''}. ` +
        'Run bun install, pikku bootstrap, pikku all and pikku db generate. Review the migration before pikku db migrate.'
    )
  },
})
