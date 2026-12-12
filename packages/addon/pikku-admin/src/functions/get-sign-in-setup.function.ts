import { pikkuFunc } from '#pikku/addon/function'
import { GetSignInSetupOutput } from '../lib/user.schemas.js'
import { pluginIds, readSignInPolicy } from '../lib/people.js'

/** The better-auth settings whose resolved value on the live instance is reported (`liveValues`). */
const CORE_OPTION_PATHS = [
  'session.expiresIn',
  'session.updateAge',
  'session.cookieCache.enabled',
  'session.cookieCache.maxAge',
  'emailAndPassword.minPasswordLength',
  'emailAndPassword.maxPasswordLength',
  'emailAndPassword.resetPasswordTokenExpiresIn',
  'emailAndPassword.autoSignIn',
  'emailVerification.sendOnSignUp',
  'emailVerification.autoSignInAfterVerification',
  'emailAndPassword.requireEmailVerification',
  'account.accountLinking.enabled',
  'account.accountLinking.trustedProviders',
  'user.changeEmail.enabled',
  'user.deleteUser.enabled',
  'trustedOrigins',
  'rateLimit.enabled',
  'rateLimit.window',
  'rateLimit.max',
]

/** The resolved value at a dotted path of the live options, when it is a plain value. */
const liveValue = (options: any, path: string): unknown => {
  let at = options
  for (const part of path.split('.')) {
    at = at?.[part]
  }
  return typeof at === 'function' ? undefined : at
}

const pluginOptions = (ctx: any, id: string): any =>
  (ctx.options?.plugins ?? []).find((plugin: any) => plugin?.id === id)?.options

export const getSignInSetup = pikkuFunc({
  title: 'Get Sign-In Setup',
  description:
    "How people sign in to this app: the better-auth plugins that are on, whether email and password and sign-up are open, the social providers, the two-step methods and lockout, the organization settings, and the app's sign-in policy (who must use two-step).",
  tags: ['admin:signin'],
  expose: true,
  scopes: ['admin:signin:read'],
  output: GetSignInSetupOutput,
  func: async ({ auth, variables }) => {
    const policy = await readSignInPolicy(variables)
    if (!auth) {
      return {
        liveValues: {},
        plugins: [],
        emailAndPassword: { enabled: false, disableSignUp: false },
        socialProviders: [],
        policy,
      }
    }
    const ctx = await (await auth()).$context
    const ids = pluginIds(ctx)
    const options = ctx.options ?? {}

    const social = Object.entries(
      (options.socialProviders ?? {}) as Record<string, any>
    )
      .filter(([, provider]) => provider && provider.enabled !== false)
      .map(([name]) => name)

    let twoFactor
    if (ids.includes('two-factor')) {
      const tf = pluginOptions(ctx, 'two-factor') ?? {}
      const lockout = tf.accountLockout ?? {}
      twoFactor = {
        methods: [
          ...(tf.totpOptions?.disable ? [] : (['totp'] as const)),
          ...(tf.backupCodeOptions?.disable ? [] : (['backupCodes'] as const)),
          ...(tf.otpOptions?.sendOTP ? (['otp'] as const) : []),
        ],
        lockout: {
          enabled: lockout.enabled ?? true,
          maxFailedAttempts: lockout.maxFailedAttempts ?? 10,
          durationSeconds: lockout.durationSeconds ?? 900,
        },
      }
    }

    let organizations
    if (ids.includes('organization')) {
      const org = pluginOptions(ctx, 'organization') ?? {}
      organizations = {
        teams: Boolean(org.teams?.enabled),
        defaultMemberLimit: policy.organizations?.defaultMemberLimit,
      }
    }

    const liveValues: Record<string, unknown> = {}
    for (const path of CORE_OPTION_PATHS) {
      const value = liveValue(options, path)
      if (value !== undefined) liveValues[path] = value
    }

    return {
      liveValues,
      plugins: ids.map((id) => ({ id, on: true as const })),
      emailAndPassword: {
        enabled: Boolean(options.emailAndPassword?.enabled),
        disableSignUp: Boolean(options.emailAndPassword?.disableSignUp),
      },
      socialProviders: social,
      twoFactor,
      organizations,
      policy,
    }
  },
})
