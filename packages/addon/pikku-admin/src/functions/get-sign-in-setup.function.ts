import { pikkuFunc } from '#pikku/addon/function'
import { GetSignInSetupOutput } from '../lib/user.schemas.js'
import { pluginIds, readSignInPolicy } from '../lib/people.js'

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

    return {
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
