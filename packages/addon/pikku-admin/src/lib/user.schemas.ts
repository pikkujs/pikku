import { z } from 'zod'

/**
 * A user, as the directory sees one. Ban state is optional because those
 * columns belong to the `pikkuBan()` plugin: a host without it reports no ban state
 * at all, which a client can render as "unknown" rather than as a misleading
 * "not banned".
 */
export const User = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string().optional(),
  image: z.string().optional(),
  createdAt: z.string().optional(),
  banned: z.boolean().optional(),
  banReason: z.string().optional(),
  banExpires: z.string().optional(),
  /**
   * Present only when `includeRoles` was asked for, and only on a host with a
   * scope service — an empty array then means the user holds no roles.
   */
  roles: z.array(z.string()).optional(),
  /**
   * The host's own `user.additionalFields`, by the names it declared them
   * under. An addon cannot know an application's columns, so it reports
   * whatever better-auth was configured with rather than a fixed shape — which
   * is what lets a directory screen render a display name or an avatar without
   * a second call into the application's own code.
   */
  fields: z.record(z.string(), z.unknown()).optional(),
  /**
   * What sort of account this is: a `person`, a `bot` (a machine user) or a
   * `guest` (the anonymous plugin's throwaway user).
   */
  kind: z.enum(['person', 'bot', 'guest']),
  username: z.string().optional(),
  /** How they last signed in: `email`, `github`, `passkey` ... (last-login-method plugin). */
  lastLoginMethod: z.string().optional(),
  /** ISO time of their newest session. Absent when they have none. */
  lastSignedInAt: z.string().optional(),
  twoFactorEnabled: z.boolean().optional(),
  /** Whether the sign-in policy requires two-step sign-in of them, given their roles. */
  mustUseTwoFactor: z.boolean().optional(),
  /** ISO time until which two-step sign-in is locked after too many wrong codes. */
  lockedUntil: z.string().optional(),
  /** For a bot: the person responsible for it. */
  ownerId: z.string().optional(),
  ownerName: z.string().optional(),
})

export const UserFilter = z.object({
  kind: z.enum(['person', 'bot', 'guest']).optional(),
  role: z.string().optional(),
  /** A last-login-method value such as `email` or `github`. */
  signedInWith: z.string().optional(),
  organizationId: z.string().optional(),
  state: z
    .enum(['lockedOut', 'paused', 'needTwoFactor', 'activeThisWeek'])
    .optional(),
})

export const UserCounts = z.object({
  everyone: z.number(),
  thisWeek: z.number(),
  lockedOut: z.number(),
  paused: z.number(),
  needTwoFactor: z.number(),
  guests: z.number().optional(),
  bots: z.number().optional(),
})

/** Which better-auth plugins the live instance has. */
export const AuthFeatures = z.object({
  organizations: z.boolean(),
  apiKeys: z.boolean(),
  machineUsers: z.boolean(),
  anonymous: z.boolean(),
  twoFactor: z.boolean(),
  passkeys: z.boolean(),
  username: z.boolean(),
  lastLoginMethod: z.boolean(),
  oauthProvider: z.boolean(),
  deviceAuthorization: z.boolean(),
  /** Whether the app has a scope service, so roles and scopes can be read and granted. */
  scopes: z.boolean(),
})

export const ListUsersInput = z.object({
  search: z.string().optional(),
  limit: z.number().int().positive().optional(),
  offset: z.number().int().nonnegative().optional(),
  /**
   * Roles cost a second query and are gated on `admin:scopes:read`, which
   * `admin:users:list` does not imply — so they are asked for rather than
   * always sent, and a caller without that scope is refused instead of
   * quietly handed a directory with no roles in it.
   */
  includeRoles: z.boolean().optional(),
  /**
   * Narrow the directory. Filtering, searching and counting read the directory
   * in memory (up to 5000 users); a plain page does not.
   */
  filter: UserFilter.optional(),
  /** Also return the directory-wide `counts`, ignoring `search` and `filter`. */
  includeCounts: z.boolean().optional(),
})

export const ListUsersOutput = z.object({
  users: z.array(User),
  /**
   * How many users match `search`, which is not `users.length` once `limit`
   * and `offset` have done their work — it is what a pager counts against.
   */
  total: z.number(),
  counts: UserCounts.optional(),
  features: AuthFeatures,
})

/**
 * A password is optional: an account created without one has no credential
 * row, so it cannot be signed into until `setUserPassword` gives it one — the
 * provisioning half of an invite, for an app that mails its own link or signs
 * users in through a social provider.
 */
export const CreateUserInput = z.object({
  email: z.string(),
  password: z.string().optional(),
  name: z.string().optional(),
})

export const CreateUserOutput = z.object({
  userId: z.string(),
})

/** Every write targets one user by id. */
export const UserRef = z.object({
  userId: z.string(),
})

export const SetUserBannedInput = z.object({
  userId: z.string(),
  banned: z.boolean(),
  reason: z.string().optional(),
  expiresInSeconds: z.number().int().positive().optional(),
})

export const SetUserPasswordInput = z.object({
  userId: z.string(),
  newPassword: z.string(),
})

/**
 * An invite is addressed by email rather than by id: the link is mailed to an
 * address, and the plugin resolves the user from it. `callbackURL` is where the
 * app wants the accepted invite to land.
 */
export const SendSignInLinkInput = z.object({
  email: z.string(),
  callbackURL: z.string().optional(),
})

/**
 * The email is a plain string here and normalised in the function, so an
 * address with stray spaces or capitals is trimmed and lowercased rather than
 * refused. `role`, when given, is granted once the link has gone out.
 */
export const InviteUserInput = z.object({
  email: z.string(),
  name: z.string().optional(),
  role: z.string().optional(),
})

/** `created` is false when the email already had an account and was reused. */
export const InviteUserOutput = z.object({
  userId: z.string(),
  created: z.boolean(),
})

export const Success = z.object({
  success: z.boolean(),
})

export const GetUserInput = z.object({ userId: z.string() })

export const GetUserOutput = z.object({
  user: User,
  roles: z.array(z.string()),
  directScopes: z.array(z.string()),
  /** Live sessions. The session token is never returned. */
  sessions: z.array(
    z.object({
      id: z.string(),
      userAgent: z.string().optional(),
      ipAddress: z.string().optional(),
      createdAt: z.string(),
      updatedAt: z.string(),
      expiresAt: z.string(),
    })
  ),
  twoFactor: z
    .object({
      enabled: z.boolean(),
      backupCodesLeft: z.number().optional(),
      lockedUntil: z.string().optional(),
      failedAttempts: z.number().optional(),
    })
    .optional(),
  passkeys: z
    .array(
      z.object({
        id: z.string(),
        name: z.string().optional(),
        deviceType: z.string().optional(),
        createdAt: z.string().optional(),
      })
    )
    .optional(),
  accounts: z.array(
    z.object({ providerId: z.string(), createdAt: z.string() })
  ),
  organizations: z
    .array(
      z.object({
        id: z.string(),
        name: z.string(),
        slug: z.string(),
        role: z.string(),
        teams: z.array(z.object({ id: z.string(), name: z.string() })),
      })
    )
    .optional(),
  apiKeys: z
    .array(
      z.object({
        id: z.string(),
        name: z.string().optional(),
        start: z.string().optional(),
        prefix: z.string().optional(),
        createdAt: z.string(),
        lastRequest: z.string().optional(),
        expiresAt: z.string().optional(),
        enabled: z.boolean(),
        rateLimitMax: z.number().optional(),
        rateLimitTimeWindow: z.number().optional(),
      })
    )
    .optional(),
  /** For a bot: who owns it. */
  owner: z
    .object({ id: z.string(), name: z.string().optional(), email: z.string() })
    .optional(),
})

export const RevokeUserSessionInput = z.object({
  userId: z.string(),
  sessionId: z.string(),
})

export const CreateUserApiKeyInput = z.object({
  userId: z.string(),
  name: z.string(),
  expiresInDays: z.number().positive().optional(),
})

/** `key` is the secret, shown this once. */
export const CreateUserApiKeyOutput = z.object({
  id: z.string(),
  key: z.string(),
  start: z.string().optional(),
})

export const RevokeUserApiKeyInput = z.object({
  userId: z.string(),
  keyId: z.string(),
})

export const CreateMachineUserInput = z.object({
  name: z.string(),
  username: z.string().optional(),
  ownerId: z.string(),
  roles: z.array(z.string()).optional(),
})

export const SetMachineUserOwnerInput = z.object({
  userId: z.string(),
  ownerId: z.string(),
})

const TwoFactorRequirement = z.union([
  z.literal('none'),
  z.literal('everyone'),
  z.object({ roles: z.array(z.string()) }),
])

export const SignInPolicy = z.object({
  twoFactor: z.object({ required: TwoFactorRequirement }),
  organizations: z
    .object({ defaultMemberLimit: z.number().int().positive().optional() })
    .optional(),
})

export const AuthOptionSchema = z.object({
  path: z.string(),
  label: z.string(),
  about: z.string(),
  kind: z.enum(['number', 'seconds', 'boolean', 'string', 'strings', 'choice']),
  default: z.unknown(),
  choices: z
    .array(z.object({ value: z.string(), label: z.string() }))
    .optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  template: z.string().optional(),
})

export const AuthRecipeCopy = z.object({
  title: z.string(),
  line: z.string(),
  about: z.string(),
  changes: z.object({
    studio: z.array(z.string()).optional(),
    tables: z.array(z.string()).optional(),
    emails: z.array(z.string()).optional(),
    signIn: z.string().optional(),
  }),
  needs: z.object({
    secrets: z.array(z.string()),
    plugins: z.array(z.string()),
  }),
  before: z.array(z.string()),
  off: z.array(z.string()),
  opensToAnyone: z.boolean().optional(),
  migration: z.boolean(),
  packages: z.array(z.string()),
  settings: z.array(z.string()).optional(),
  options: z.array(AuthOptionSchema),
})

export const AuthCoreSectionSchema = z.object({
  id: z.string(),
  title: z.string(),
  line: z.string(),
  about: z.string(),
  options: z.array(AuthOptionSchema),
})

export const GetSignInSetupOutput = z.object({
  /** Copy and settings for every plugin recipe, on or off, by plugin id. */
  recipes: z.record(z.string(), AuthRecipeCopy),
  /** better-auth's own settings, in groups. */
  core: z.array(AuthCoreSectionSchema),
  /** What the live instance resolved for each core setting's path, where it is set. */
  liveValues: z.record(z.string(), z.unknown()),
  /** Every plugin id on the live instance. */
  plugins: z.array(z.object({ id: z.string(), on: z.literal(true) })),
  emailAndPassword: z.object({
    enabled: z.boolean(),
    disableSignUp: z.boolean(),
  }),
  socialProviders: z.array(z.string()),
  twoFactor: z
    .object({
      methods: z.array(z.enum(['totp', 'backupCodes', 'otp'])),
      lockout: z.object({
        enabled: z.boolean(),
        maxFailedAttempts: z.number(),
        durationSeconds: z.number(),
      }),
    })
    .optional(),
  organizations: z
    .object({
      teams: z.boolean(),
      defaultMemberLimit: z.number().optional(),
    })
    .optional(),
  policy: SignInPolicy,
})

export const SetSignInPolicyInput = z.object({ policy: SignInPolicy })
