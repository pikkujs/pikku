import { pikkuSessionlessFunc } from '#pikku/function'
import { enableProjectAuth } from '../../utils/enable-project-auth.js'
import { EnableAuthInput } from './enable-auth.schemas.js'

export const enableAuth = pikkuSessionlessFunc({
  input: EnableAuthInput,
  func: async ({ config, logger }, input) => {
    const { enabled, changed } = await enableProjectAuth(
      config.configDir,
      input?.providers
    )
    if (!enabled) {
      logger.info(
        'Better Auth is already enabled with a custom definition. No files changed.'
      )
      logger.info(
        'Configure providers and their secrets in the existing pikkuBetterAuth setup. Run pikku all and verify sign-in and session retrieval with the configured Better Auth client.'
      )
      return
    }
    logger.info(
      `Better Auth ${changed ? 'configured' : 'already enabled'} for ${enabled.join(', ')}.`
    )
    logger.info(
      'Public sign-up is disabled. ' +
        `Configure BETTER_AUTH_SECRET${enabled.includes('google') ? ' and GOOGLE_OAUTH (clientId, clientSecret)' : ''}. ` +
        'Run bun install, pikku bootstrap, pikku all and pikku db generate. Review the migration before pikku db migrate.\n' +
        (enabled.includes('email-password')
          ? 'On a fresh backend, provision an authorized account server-side with createAuthUser(auth, { email, password }) from @pikku/better-auth. Keep credentials out of source control.\n'
          : '') +
        'Connect the Better Auth client to /api/auth in the chosen frontend. No pages are installed. Sign in with an existing account and verify the session via GET /api/auth/get-session.'
    )
  },
})
