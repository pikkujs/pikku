/**
 * Metadata for the settings Studio lets people change, by plugin and for
 * better-auth itself. Plain data: defaults are better-auth 1.7.30's, and every
 * path was checked against its type definitions.
 */
export interface AuthOption {
  /** Dotted path inside the options object (the plugin call's, or `betterAuth({ ... })`'s). */
  path: string
  label: string
  /** What it does, in plain words. */
  about: string
  kind: 'number' | 'seconds' | 'boolean' | 'string' | 'strings' | 'choice'
  /** better-auth's default when the option is not set. */
  default: unknown
  choices?: Array<{ value: string; label: string }>
  min?: number
  max?: number
  /**
   * When the option is written as code rather than a bare value, the source
   * text to write with `$value` standing for the value, through
   * `setAuthPluginOption`. `readAuthOptions` then reports the source and `value`
   * is the number found in it.
   */
  template?: string
}

export interface AuthCoreSection {
  id: string
  title: string
  line: string
  about: string
  options: AuthOption[]
}

const bool = (
  path: string,
  label: string,
  about: string,
  def: boolean
): AuthOption => ({ path, label, about, kind: 'boolean', default: def })
const secs = (
  path: string,
  label: string,
  about: string,
  def: unknown,
  min = 1
): AuthOption => ({ path, label, about, kind: 'seconds', default: def, min })
const num = (
  path: string,
  label: string,
  about: string,
  def: unknown,
  min = 1,
  max?: number
): AuthOption => ({
  path,
  label,
  about,
  kind: 'number',
  default: def,
  min,
  ...(max ? { max } : {}),
})
const str = (
  path: string,
  label: string,
  about: string,
  def: unknown
): AuthOption => ({ path, label, about, kind: 'string', default: def })

/** Settings of each plugin, by the plugin's runtime id. */
export const AUTH_PLUGIN_OPTIONS: Record<string, AuthOption[]> = {
  organization: [
    bool(
      'allowUserToCreateOrganization',
      'People can start organizations',
      'Whether any signed-in person may create an organization, or only admins do it for them.',
      true
    ),
    {
      path: 'creatorRole',
      label: 'Role of whoever creates one',
      about: 'The role the person who creates an organization gets inside it.',
      kind: 'choice',
      default: 'owner',
      choices: [
        { value: 'owner', label: 'Owner' },
        { value: 'admin', label: 'Admin' },
      ],
    },
    secs(
      'invitationExpiresIn',
      'Invitations last',
      'How long an invitation can be accepted, in seconds.',
      172800
    ),
    num(
      'membershipLimit',
      'Members per organization',
      'The most people one organization can have.',
      100
    ),
  ],
  'two-factor': [
    str(
      'issuer',
      'Name in the authenticator app',
      'The name people see next to their code in their authenticator app.',
      undefined
    ),
    num(
      'accountLockout.maxFailedAttempts',
      'Wrong codes before locking',
      'How many wrong codes in a row lock two-step sign-in for that person.',
      10
    ),
    secs(
      'accountLockout.durationSeconds',
      'Locked for',
      'How long two-step stays locked after too many wrong codes, in seconds.',
      900
    ),
  ],
  passkey: [
    str(
      'rpName',
      'Name shown with the passkey',
      'The app name people see when they create or use a passkey.',
      undefined
    ),
  ],
  'api-key': [
    secs(
      'keyExpiration.defaultExpiresIn',
      'Keys last',
      'How long a new key works by default, in seconds. Empty means it never expires.',
      null
    ),
    str(
      'defaultPrefix',
      'Key prefix',
      'Text every key starts with, so people can tell where a key is from.',
      undefined
    ),
    num(
      'rateLimit.timeWindow',
      'Rate limit window',
      'The period over which requests are counted, in milliseconds.',
      86400000
    ),
    num(
      'rateLimit.maxRequests',
      'Requests per window',
      'How many requests one key may make in that period.',
      10
    ),
  ],
  'magic-link': [
    secs(
      'expiresIn',
      'Link lasts',
      'How long a sign-in link works, in seconds.',
      300
    ),
  ],
  'email-otp': [
    secs(
      'expiresIn',
      'Code lasts',
      'How long an emailed code works, in seconds.',
      300
    ),
    num(
      'allowedAttempts',
      'Tries per code',
      'How many times a code can be entered wrongly before it stops working.',
      3
    ),
  ],
}

/** Settings of better-auth itself, under `betterAuth({ ... })`. */
export const CORE_AUTH_SECTIONS: AuthCoreSection[] = [
  {
    id: 'sessions',
    title: 'Sessions',
    line: 'How long people stay signed in.',
    about:
      'A session is a signed-in browser or device. Longer sessions mean fewer sign-ins and a longer window if a device is lost.',
    options: [
      secs(
        'session.expiresIn',
        'Stay signed in for',
        'How long a session lasts without being renewed, in seconds.',
        604800
      ),
      secs(
        'session.updateAge',
        'Renew after',
        'How often an active session is extended, in seconds.',
        86400
      ),
      bool(
        'session.cookieCache.enabled',
        'Trust the cookie for a while',
        'Skips a database check on each request. A ban or sign-out can take up to the next setting to show.',
        false
      ),
      secs(
        'session.cookieCache.maxAge',
        'Trust the cookie for',
        'How long the cookie is trusted before it is checked again, in seconds.',
        300
      ),
    ],
  },
  {
    id: 'passwords',
    title: 'Passwords',
    line: 'Rules for passwords.',
    about: 'Applies when someone sets or changes a password.',
    options: [
      num(
        'emailAndPassword.minPasswordLength',
        'Shortest password',
        'The fewest characters a password may have.',
        8
      ),
      num(
        'emailAndPassword.maxPasswordLength',
        'Longest password',
        'The most characters a password may have.',
        128
      ),
      secs(
        'emailAndPassword.resetPasswordTokenExpiresIn',
        'Reset link lasts',
        'How long a password reset link works, in seconds.',
        3600
      ),
      bool(
        'emailAndPassword.autoSignIn',
        'Sign in after sign-up',
        'Whether a new account is signed in straight away.',
        true
      ),
    ],
  },
  {
    id: 'email-check',
    title: 'Email check',
    line: 'Whether people must prove their email address.',
    about: 'Sends a link to confirm the address belongs to them.',
    options: [
      bool(
        'emailVerification.sendOnSignUp',
        'Check on sign-up',
        'Send the confirmation email as soon as someone signs up.',
        false
      ),
      bool(
        'emailVerification.autoSignInAfterVerification',
        'Sign in after confirming',
        'Sign people in when they click the confirmation link.',
        false
      ),
      bool(
        'emailAndPassword.requireEmailVerification',
        'Require it to sign in',
        'Refuse sign-in until the address is confirmed.',
        false
      ),
    ],
  },
  {
    id: 'linking',
    title: 'Linking accounts',
    line: 'Joining several sign-in methods to one person.',
    about:
      'When the same email signs in a new way, it can be linked to the existing account instead of making a second one.',
    options: [
      bool(
        'account.accountLinking.enabled',
        'Link accounts',
        'Allow one person to have several sign-in methods.',
        true
      ),
      {
        path: 'account.accountLinking.trustedProviders',
        label: 'Providers that link automatically',
        about:
          'Sign-in providers trusted to confirm an email, so their accounts link without a check.',
        kind: 'strings',
        default: [],
      },
    ],
  },
  {
    id: 'account-changes',
    title: 'Account changes',
    line: 'What people can do to their own account.',
    about: 'Changing the email and deleting the account from within the app.',
    options: [
      bool(
        'user.changeEmail.enabled',
        'Change their email',
        'Let people change their own email address.',
        false
      ),
      bool(
        'user.deleteUser.enabled',
        'Delete their account',
        'Let people delete their own account.',
        false
      ),
    ],
  },
  {
    id: 'allowed-sites',
    title: 'Allowed sites',
    line: 'Websites that may send people to sign in.',
    about:
      'Sign-in only redirects back to the app and to the sites listed here.',
    options: [
      {
        path: 'trustedOrigins',
        label: 'Allowed sites',
        about:
          'Web addresses (with https://) that may start a sign-in and receive the person back.',
        kind: 'strings',
        default: [],
      },
    ],
  },
  {
    id: 'rate-limit',
    title: 'Too many tries',
    line: 'Slow down people who hammer the sign-in routes.',
    about:
      'Counts requests per address and refuses the extras for a moment. By default it is only on in production.',
    options: [
      bool(
        'rateLimit.enabled',
        'Limit requests',
        'Turn the limit on. Unset means on in production only.',
        false
      ),
      secs(
        'rateLimit.window',
        'Window',
        'The period requests are counted over, in seconds.',
        10
      ),
      num(
        'rateLimit.max',
        'Requests per window',
        'How many requests one address may make in that period.',
        100
      ),
    ],
  },
]
