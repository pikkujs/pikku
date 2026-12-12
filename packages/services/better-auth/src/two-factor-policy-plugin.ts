import { createAuthMiddleware } from 'better-auth/api'
import type { BetterAuthPlugin } from 'better-auth'
import type { ScopeService } from '@pikku/core/services'
import {
  mustUseTwoFactor,
  parseSignInPolicy,
  SIGN_IN_POLICY_VARIABLE,
} from './sign-in-policy.js'

/** The plugin's id. */
export const TWO_FACTOR_POLICY_PLUGIN_ID = 'pikku-two-factor-policy'

/** Sign-in routes whose successful response carries the flag. */
const SIGN_IN_PATHS = new Set([
  '/sign-in/email',
  '/sign-in/username',
  '/sign-in/phone-number',
  '/sign-in/email-otp',
])

/** Options for {@link pikkuTwoFactorPolicy}. */
export interface TwoFactorPolicyOptions {
  /** Reads the `PIKKU_SIGN_IN_POLICY` variable: `services.variables`. */
  variables: { get: (name: string) => Promise<unknown> }
  /** Resolves the roles the policy is checked against. Without it, only 'everyone' applies. */
  scopeService?: Pick<ScopeService, 'listUserRoles'>
}

/**
 * Tells the app when a person who just signed in must set up two-step sign-in.
 *
 * After a successful sign-in, if the person has not turned two-step on and the
 * app's sign-in policy (the `PIKKU_SIGN_IN_POLICY` variable) requires it of them,
 * the JSON response gains `twoFactorSetupRequired: true`. The app decides what
 * to do with it — typically send them to the setup page.
 *
 * It is deliberately non-blocking: the session is still created and nobody is
 * locked out, and any failure reading the policy is swallowed, because a
 * broken policy must never take sign-in down.
 */
export const pikkuTwoFactorPolicy = (
  options: TwoFactorPolicyOptions
): BetterAuthPlugin => ({
  id: TWO_FACTOR_POLICY_PLUGIN_ID,
  hooks: {
    after: [
      {
        matcher: (context) => SIGN_IN_PATHS.has(context.path ?? ''),
        handler: createAuthMiddleware(async (ctx) => {
          try {
            const session = ctx.context.newSession
            if (!session || (session.user as any).twoFactorEnabled) {
              return
            }
            const returned = ctx.context.returned
            if (
              typeof returned !== 'object' ||
              returned === null ||
              returned instanceof Response ||
              returned instanceof Error
            ) {
              return
            }
            const policy = parseSignInPolicy(
              await options.variables.get(SIGN_IN_POLICY_VARIABLE)
            )
            const roles = options.scopeService
              ? await options.scopeService.listUserRoles(session.user.id)
              : []
            if (!mustUseTwoFactor(policy, roles)) {
              return
            }
            return ctx.json({ ...returned, twoFactorSetupRequired: true })
          } catch {
            return
          }
        }),
      },
    ],
  },
})
