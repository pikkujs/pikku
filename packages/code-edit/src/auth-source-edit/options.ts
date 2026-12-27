/**
 * The settings that tools editing the auth file can change, by plugin and for better-auth
 * itself: option paths, kinds, defaults (better-auth 1.7.30's) and limits. No
 * wording lives here; every path was checked against better-auth's types.
 */
export interface AuthOption {
  /** Dotted path inside the options object (the plugin call's, or `betterAuth({ ... })`'s). */
  path: string
  kind: 'number' | 'seconds' | 'boolean' | 'string' | 'strings' | 'choice'
  /** better-auth's default when the option is not set. */
  default: unknown
  /** The values a `choice` option may take. */
  choices?: string[]
  min?: number
  max?: number
  /**
   * When the option is written as code rather than a bare value, the source
   * text to write with `$value` standing for the value, through
   * `setAuthPluginOption`. `readAuthOptions` then reports the source.
   */
  template?: string
  /** Imports the template's code needs in the file. */
  imports?: Array<{ from: string; names: string[] }>
}

export interface AuthCoreSection {
  id: string
  options: AuthOption[]
}

/** Settings of each plugin, by the plugin's runtime id. */
export const AUTH_PLUGIN_OPTIONS: Record<string, AuthOption[]> = {
  'magic-link': [{ path: 'expiresIn', kind: 'seconds', default: 300, min: 1 }],
  'email-otp': [
    { path: 'expiresIn', kind: 'seconds', default: 300, min: 1 },
    { path: 'allowedAttempts', kind: 'number', default: 3, min: 1 },
  ],
  passkey: [{ path: 'rpName', kind: 'string', default: undefined }],
  'two-factor': [
    { path: 'issuer', kind: 'string', default: undefined },
    {
      path: 'accountLockout.maxFailedAttempts',
      kind: 'number',
      default: 10,
      min: 1,
    },
    {
      path: 'accountLockout.durationSeconds',
      kind: 'seconds',
      default: 900,
      min: 1,
    },
  ],
  organization: [
    { path: 'allowUserToCreateOrganization', kind: 'boolean', default: true },
    { path: 'teams.enabled', kind: 'boolean', default: false },
    {
      path: 'creatorRole',
      kind: 'choice',
      default: 'owner',
      choices: ['owner', 'admin'],
    },
    { path: 'invitationExpiresIn', kind: 'seconds', default: 172800, min: 1 },
    {
      path: 'membershipLimit',
      kind: 'number',
      default: 100,
      min: 1,
      template: 'organizationMemberLimit({ default: $value })',
      imports: [
        { from: '@pikku/better-auth', names: ['organizationMemberLimit'] },
      ],
    },
  ],
  'api-key': [
    {
      path: 'keyExpiration.defaultExpiresIn',
      kind: 'seconds',
      default: null,
      min: 1,
    },
    { path: 'defaultPrefix', kind: 'string', default: undefined },
    { path: 'rateLimit.timeWindow', kind: 'number', default: 86400000, min: 1 },
    { path: 'rateLimit.maxRequests', kind: 'number', default: 10, min: 1 },
  ],
}

export const CORE_AUTH_SECTIONS: AuthCoreSection[] = [
  {
    id: 'sessions',
    options: [
      { path: 'session.expiresIn', kind: 'seconds', default: 604800, min: 1 },
      { path: 'session.updateAge', kind: 'seconds', default: 86400, min: 1 },
      { path: 'session.cookieCache.enabled', kind: 'boolean', default: false },
      {
        path: 'session.cookieCache.maxAge',
        kind: 'seconds',
        default: 300,
        min: 1,
      },
    ],
  },
  {
    id: 'passwords',
    options: [
      {
        path: 'emailAndPassword.minPasswordLength',
        kind: 'number',
        default: 8,
        min: 1,
      },
      {
        path: 'emailAndPassword.maxPasswordLength',
        kind: 'number',
        default: 128,
        min: 1,
      },
      {
        path: 'emailAndPassword.resetPasswordTokenExpiresIn',
        kind: 'seconds',
        default: 3600,
        min: 1,
      },
      { path: 'emailAndPassword.autoSignIn', kind: 'boolean', default: true },
    ],
  },
  {
    id: 'email-check',
    options: [
      {
        path: 'emailVerification.sendOnSignUp',
        kind: 'boolean',
        default: false,
      },
      {
        path: 'emailVerification.autoSignInAfterVerification',
        kind: 'boolean',
        default: false,
      },
      {
        path: 'emailAndPassword.requireEmailVerification',
        kind: 'boolean',
        default: false,
      },
    ],
  },
  {
    id: 'linking',
    options: [
      {
        path: 'account.accountLinking.enabled',
        kind: 'boolean',
        default: true,
      },
      {
        path: 'account.accountLinking.trustedProviders',
        kind: 'strings',
        default: [],
      },
    ],
  },
  {
    id: 'account-changes',
    options: [
      { path: 'user.changeEmail.enabled', kind: 'boolean', default: false },
      { path: 'user.deleteUser.enabled', kind: 'boolean', default: false },
    ],
  },
  {
    id: 'allowed-sites',
    options: [{ path: 'trustedOrigins', kind: 'strings', default: [] }],
  },
  {
    id: 'rate-limit',
    options: [
      { path: 'rateLimit.enabled', kind: 'boolean', default: false },
      { path: 'rateLimit.window', kind: 'seconds', default: 10, min: 1 },
      { path: 'rateLimit.max', kind: 'number', default: 100, min: 1 },
    ],
  },
]
