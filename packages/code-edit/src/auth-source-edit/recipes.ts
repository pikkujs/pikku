import { AUTH_PLUGIN_OPTIONS, type AuthOption } from './options.js'
import type { EditableRecipe } from './editor.js'

/**
 * Everything needed to turn one official better-auth plugin on in a
 * `pikkuBetterAuth(...)` file, as data: the call to add, the imports and
 * services it needs, what it reads from outside, and the packages and database
 * work that follow. Keyed by the plugin's runtime id (what `getSignInSetup`
 * reports), so a screen that shows the live plugins can offer the matching
 * recipe. Turned on and off by `setAuthPlugin`.
 */
export interface AuthPluginRecipe extends EditableRecipe {
  /** The plugin's runtime id. */
  id: string
  /** The source text of the call, with default options. Indented from column 0. */
  call: string
  /** The client-side plugin to add to the auth client, when the plugin has one. */
  clientPlugin?: { from: string; name: string }
  /** Secrets the call reads, by name. */
  secrets: string[]
  /** Variables the call reads, by name. */
  variables: string[]
  /** npm packages to install for the plugin. */
  packages: string[]
  /** Whether the plugin adds tables or columns, so `pikku db generate` and migrate must run. */
  migration: boolean
  /** Table names it adds. */
  tables: string[]
  /** What it depends on: the secrets it reads and the other plugin ids it needs. */
  needs: { secrets: string[]; plugins: string[] }
  /** Whether it lets anyone make an account or get in without an invitation. */
  opensToAnyone?: boolean
  /** The settings that can be changed, with their defaults. */
  options: AuthOption[]
}

const PLUGINS = 'better-auth/plugins'

const optionalSecret = (name: string) =>
  `await secrets.getSecret('${name}').then((secret) => secret.reveal(), () => '')`

type RecipeCode = Omit<
  AuthPluginRecipe,
  'factory' | 'tables' | 'needs' | 'opensToAnyone' | 'options'
> & { factory?: string }

/** Per plugin: the tables it adds, the other plugins it needs, and whether it opens the app to anyone. */
const META: Record<
  string,
  { plugins: string[]; tables: string[]; opensToAnyone?: boolean }
> = {
  'magic-link': {
    plugins: [],
    tables: [],
  },
  'email-otp': {
    plugins: [],
    tables: [],
  },
  username: {
    plugins: [],
    tables: [],
  },
  passkey: {
    tables: ['passkey'],
    plugins: [],
  },
  'phone-number': {
    plugins: [],
    tables: [],
  },
  anonymous: {
    opensToAnyone: true,
    plugins: [],
    tables: [],
  },
  siwe: {
    opensToAnyone: true,
    tables: ['walletAddress'],
    plugins: [],
  },
  sso: {
    plugins: ['organization'],
    tables: ['ssoProvider'],
  },
  'generic-oauth': {
    plugins: [],
    tables: [],
  },
  'one-tap': {
    plugins: [],
    tables: [],
  },
  'two-factor': {
    tables: ['twoFactor'],
    plugins: [],
  },
  'have-i-been-pwned': {
    plugins: [],
    tables: [],
  },
  captcha: {
    plugins: [],
    tables: [],
  },
  'last-login-method': {
    plugins: [],
    tables: [],
  },
  'multi-session': {
    plugins: [],
    tables: [],
  },
  'device-authorization': {
    tables: ['deviceCode'],
    plugins: [],
  },
  organization: {
    tables: ['organization', 'member', 'invitation', 'team', 'teamMember'],
    plugins: [],
  },
  scim: {
    plugins: ['organization'],
    tables: ['scimProvider'],
  },
  'api-key': {
    tables: ['apikey'],
    plugins: [],
  },
  'oauth-provider': {
    plugins: ['jwt'],
    tables: [
      'oauthClient',
      'oauthAccessToken',
      'oauthRefreshToken',
      'oauthConsent',
    ],
  },
  jwt: {
    tables: ['jwks'],
    plugins: [],
  },
  bearer: {
    plugins: [],
    tables: [],
  },
  'one-time-token': {
    plugins: [],
    tables: [],
  },
  'oauth-popup': {
    plugins: ['bearer'],
    tables: [],
  },
  cimd: {
    plugins: ['oauth-provider'],
    opensToAnyone: true,
    tables: [],
  },
  'pikku-machine-user': { plugins: [], tables: [] },
  'pikku-two-factor-policy': { plugins: ['two-factor'], tables: [] },
  'pikku-ban': {
    plugins: [],
    tables: [],
  },
}

const recipe = (r: RecipeCode): AuthPluginRecipe => {
  const meta = META[r.id]
  if (!meta) {
    throw new Error(`No metadata for the ${r.id} recipe`)
  }
  return {
    factory: r.id,
    ...r,
    tables: meta.tables,
    needs: { secrets: r.secrets, plugins: meta.plugins },
    ...(meta.opensToAnyone ? { opensToAnyone: true } : {}),
    options: AUTH_PLUGIN_OPTIONS[r.id] ?? [],
  }
}

/** One recipe per official plugin the probe app uses. */
export const AUTH_PLUGIN_RECIPES: Record<string, AuthPluginRecipe> = {
  'magic-link': recipe({
    id: 'magic-link',
    factory: 'magicLink',
    imports: [{ from: PLUGINS, names: ['magicLink'] }],
    call: `magicLink({
  disableSignUp: true,
  expiresIn: 60 * 60 * 24 * 7,
  storeToken: 'hashed',
  sendMagicLink: async ({ email, url }) => {
    await messaging.email.send({
      to: email,
      template: { name: 'magic-link', data: { email, signInUrl: url } },
    })
  },
})`,
    services: ['messaging'],
    clientPlugin: {
      from: 'better-auth/client/plugins',
      name: 'magicLinkClient',
    },
    secrets: [],
    variables: [],
    packages: [],
    migration: true,
  }),
  'email-otp': recipe({
    id: 'email-otp',
    factory: 'emailOTP',
    imports: [{ from: PLUGINS, names: ['emailOTP'] }],
    call: `emailOTP({
  disableSignUp: true,
  expiresIn: 5 * 60,
  storeOTP: 'hashed',
  sendVerificationOTP: async ({ email, otp, type }) => {
    await messaging.email.send({
      to: email,
      template: {
        name: 'one-time-code',
        data: { email, code: otp, purpose: type, expiresInMinutes: 5 },
      },
    })
  },
})`,
    services: ['messaging'],
    clientPlugin: {
      from: 'better-auth/client/plugins',
      name: 'emailOTPClient',
    },
    secrets: [],
    variables: [],
    packages: [],
    migration: true,
  }),
  username: recipe({
    id: 'username',
    imports: [{ from: PLUGINS, names: ['username'] }],
    call: 'username()',
    services: [],
    clientPlugin: {
      from: 'better-auth/client/plugins',
      name: 'usernameClient',
    },
    secrets: [],
    variables: [],
    packages: [],
    migration: true,
  }),
  passkey: recipe({
    id: 'passkey',
    imports: [{ from: '@better-auth/passkey', names: ['passkey'] }],
    call: "passkey({ rpName: 'My app' })",
    services: [],
    clientPlugin: {
      from: '@better-auth/passkey/client',
      name: 'passkeyClient',
    },
    secrets: [],
    variables: [],
    packages: ['@better-auth/passkey'],
    migration: true,
  }),
  'phone-number': recipe({
    id: 'phone-number',
    factory: 'phoneNumber',
    imports: [{ from: PLUGINS, names: ['phoneNumber'] }],
    call: `phoneNumber({
  // DEV ONLY: there is no SMS service, so the code is logged instead of sent. Replace this with a real sender.
  sendOTP: ({ phoneNumber, code }) => {
    logger.warn(\`[dev-only SMS] sign-in code for \${phoneNumber}: \${code}\`)
  },
})`,
    services: ['logger'],
    clientPlugin: {
      from: 'better-auth/client/plugins',
      name: 'phoneNumberClient',
    },
    secrets: [],
    variables: [],
    packages: [],
    migration: true,
  }),
  anonymous: recipe({
    id: 'anonymous',
    imports: [{ from: PLUGINS, names: ['anonymous'] }],
    call: 'anonymous()',
    services: [],
    clientPlugin: {
      from: 'better-auth/client/plugins',
      name: 'anonymousClient',
    },
    secrets: [],
    variables: [],
    packages: [],
    migration: true,
  }),
  siwe: recipe({
    id: 'siwe',
    imports: [
      { from: PLUGINS, names: ['siwe'] },
      { from: 'better-auth/crypto', names: ['generateRandomString'] },
      { from: 'viem', names: ['verifyMessage'] },
    ],
    call: `siwe({
  domain: ((await variables.get('APP_URL')) ?? '') ? new URL(String(await variables.get('APP_URL'))).host : 'localhost',
  getNonce: async () => generateRandomString(32),
  verifyMessage: async ({ message, signature, address }) => {
    try {
      return await verifyMessage({
        address: address as \`0x\${string}\`,
        message,
        signature: signature as \`0x\${string}\`,
      })
    } catch {
      return false
    }
  },
})`,
    services: ['variables'],
    clientPlugin: { from: 'better-auth/client/plugins', name: 'siweClient' },
    secrets: [],
    variables: ['APP_URL'],
    packages: ['viem'],
    migration: true,
  }),
  sso: recipe({
    id: 'sso',
    imports: [{ from: '@better-auth/sso', names: ['sso'] }],
    call: `sso({
  disableImplicitSignUp: true,
  domainVerification: { enabled: true },
})`,
    services: [],
    clientPlugin: { from: '@better-auth/sso/client', name: 'ssoClient' },
    secrets: [],
    variables: [],
    packages: ['@better-auth/sso'],
    migration: true,
  }),
  'generic-oauth': recipe({
    id: 'generic-oauth',
    factory: 'genericOAuth',
    imports: [{ from: PLUGINS, names: ['genericOAuth'] }],
    call: `genericOAuth({
  config: [
    {
      providerId: 'oidc',
      name: 'Company sign-in',
      discoveryUrl: (await variables.get('OIDC_DISCOVERY_URL')) ?? '',
      clientId: (await variables.get('OIDC_CLIENT_ID')) ?? '',
      clientSecret: ${optionalSecret('OIDC_CLIENT_SECRET')},
      scopes: ['openid', 'email', 'profile'],
      disableImplicitSignUp: true,
    },
  ],
})`,
    services: ['variables', 'secrets'],
    clientPlugin: {
      from: 'better-auth/client/plugins',
      name: 'genericOAuthClient',
    },
    secrets: ['OIDC_CLIENT_SECRET'],
    variables: ['OIDC_DISCOVERY_URL', 'OIDC_CLIENT_ID'],
    packages: [],
    migration: false,
  }),
  'one-tap': recipe({
    id: 'one-tap',
    factory: 'oneTap',
    imports: [{ from: PLUGINS, names: ['oneTap'] }],
    call: "oneTap({ clientId: (await variables.get('GOOGLE_CLIENT_ID')) || undefined, disableSignup: true })",
    services: ['variables'],
    clientPlugin: { from: 'better-auth/client/plugins', name: 'oneTapClient' },
    secrets: [],
    variables: ['GOOGLE_CLIENT_ID'],
    packages: [],
    migration: false,
  }),
  'two-factor': recipe({
    id: 'two-factor',
    factory: 'twoFactor',
    imports: [{ from: PLUGINS, names: ['twoFactor'] }],
    call: `twoFactor({
  issuer: 'My app',
  accountLockout: { enabled: true, maxFailedAttempts: 5, durationSeconds: 900 },
  otpOptions: {
    period: 3,
    sendOTP: async ({ user, otp }) => {
      await messaging.email.send({
        to: user.email,
        template: {
          name: 'one-time-code',
          data: { email: user.email, code: otp, purpose: 'two-factor', expiresInMinutes: 3 },
        },
      })
    },
  },
})`,
    services: ['messaging'],
    clientPlugin: {
      from: 'better-auth/client/plugins',
      name: 'twoFactorClient',
    },
    secrets: [],
    variables: [],
    packages: [],
    migration: true,
  }),
  'have-i-been-pwned': recipe({
    id: 'have-i-been-pwned',
    factory: 'haveIBeenPwned',
    imports: [{ from: PLUGINS, names: ['haveIBeenPwned'] }],
    call: 'haveIBeenPwned()',
    services: [],
    secrets: [],
    variables: [],
    packages: [],
    migration: false,
  }),
  captcha: recipe({
    id: 'captcha',
    imports: [{ from: PLUGINS, names: ['captcha'] }],
    call: `captcha({
  provider: 'cloudflare-turnstile',
  secretKey: ${optionalSecret('CAPTCHA_SECRET_KEY')},
})`,
    services: ['secrets'],
    secrets: ['CAPTCHA_SECRET_KEY'],
    variables: [],
    packages: [],
    migration: false,
  }),
  'last-login-method': recipe({
    id: 'last-login-method',
    factory: 'lastLoginMethod',
    imports: [{ from: PLUGINS, names: ['lastLoginMethod'] }],
    call: 'lastLoginMethod({ storeInDatabase: true })',
    services: [],
    clientPlugin: {
      from: 'better-auth/client/plugins',
      name: 'lastLoginMethodClient',
    },
    secrets: [],
    variables: [],
    packages: [],
    migration: true,
  }),
  'multi-session': recipe({
    id: 'multi-session',
    factory: 'multiSession',
    imports: [{ from: PLUGINS, names: ['multiSession'] }],
    call: 'multiSession()',
    services: [],
    clientPlugin: {
      from: 'better-auth/client/plugins',
      name: 'multiSessionClient',
    },
    secrets: [],
    variables: [],
    packages: [],
    migration: false,
  }),
  'device-authorization': recipe({
    id: 'device-authorization',
    factory: 'deviceAuthorization',
    imports: [{ from: PLUGINS, names: ['deviceAuthorization'] }],
    call: `deviceAuthorization({
  verificationUri: \`\${String((await variables.get('APP_URL')) ?? '').replace(/\\/$/, '')}/app/auth/device\`,
  expiresIn: '30m',
  interval: '5s',
})`,
    services: ['variables'],
    clientPlugin: {
      from: 'better-auth/client/plugins',
      name: 'deviceAuthorizationClient',
    },
    secrets: [],
    variables: ['APP_URL'],
    packages: [],
    migration: true,
  }),
  organization: recipe({
    id: 'organization',
    imports: [
      { from: PLUGINS, names: ['organization'] },
      { from: '@pikku/better-auth', names: ['organizationMemberLimit'] },
    ],
    call: `organization({
  teams: { enabled: true },
  membershipLimit: organizationMemberLimit({ default: 100 }),
  sendInvitationEmail: async ({ id, email, organization, inviter }) => {
    await messaging.email.send({
      to: email,
      template: {
        name: 'invitation',
        data: {
          inviteUrl: \`\${String((await variables.get('APP_URL')) ?? '').replace(/\\/$/, '')}/app/auth/accept-invitation/\${id}\`,
          organizationName: organization.name,
          inviterName: inviter.user.name,
        },
      },
    })
  },
})`,
    services: ['messaging', 'variables'],
    clientPlugin: {
      from: 'better-auth/client/plugins',
      name: 'organizationClient',
    },
    secrets: [],
    variables: ['APP_URL'],
    packages: [],
    migration: true,
  }),
  scim: recipe({
    id: 'scim',
    imports: [{ from: '@better-auth/scim', names: ['scim'] }],
    call: `scim({
  connections: [],
  managedConnections: {
    credentialHashSecret: \`scim-credential-hash:\${(await secrets.getSecret('BETTER_AUTH_SECRET')).reveal()}\`,
  },
})`,
    services: ['secrets'],
    clientPlugin: { from: '@better-auth/scim/client', name: 'scimClient' },
    secrets: ['BETTER_AUTH_SECRET'],
    variables: [],
    packages: ['@better-auth/scim'],
    migration: true,
  }),
  'api-key': recipe({
    id: 'api-key',
    factory: 'apiKey',
    imports: [{ from: '@better-auth/api-key', names: ['apiKey'] }],
    call: `apiKey({
  references: 'user',
  defaultPrefix: 'app_',
  enableMetadata: true,
  rateLimit: { enabled: true, timeWindow: 60 * 1000, maxRequests: 600 },
})`,
    services: [],
    clientPlugin: { from: '@better-auth/api-key/client', name: 'apiKeyClient' },
    secrets: [],
    variables: [],
    packages: ['@better-auth/api-key'],
    migration: true,
  }),
  'oauth-provider': recipe({
    id: 'oauth-provider',
    factory: 'oauthProvider',
    imports: [
      { from: '@better-auth/oauth-provider', names: ['oauthProvider'] },
    ],
    call: `oauthProvider({
  loginPage: '/app/auth/login',
  consentPage: '/app/auth/consent',
  scopes: ['openid', 'profile', 'email', 'offline_access'],
  grantTypes: ['authorization_code', 'client_credentials', 'refresh_token'],
})`,
    services: [],
    clientPlugin: {
      from: '@better-auth/oauth-provider/client',
      name: 'oauthProviderClient',
    },
    secrets: [],
    variables: [],
    packages: ['@better-auth/oauth-provider'],
    migration: true,
  }),
  jwt: recipe({
    id: 'jwt',
    imports: [{ from: PLUGINS, names: ['jwt'] }],
    call: 'jwt()',
    services: [],
    secrets: [],
    variables: [],
    packages: [],
    migration: true,
  }),
  bearer: recipe({
    id: 'bearer',
    imports: [{ from: PLUGINS, names: ['bearer'] }],
    call: 'bearer()',
    services: [],
    secrets: [],
    variables: [],
    packages: [],
    migration: false,
  }),
  'one-time-token': recipe({
    id: 'one-time-token',
    factory: 'oneTimeToken',
    imports: [{ from: PLUGINS, names: ['oneTimeToken'] }],
    call: 'oneTimeToken()',
    services: [],
    clientPlugin: {
      from: 'better-auth/client/plugins',
      name: 'oneTimeTokenClient',
    },
    secrets: [],
    variables: [],
    packages: [],
    migration: false,
  }),
  'oauth-popup': recipe({
    id: 'oauth-popup',
    factory: 'oauthPopup',
    imports: [{ from: PLUGINS, names: ['oauthPopup'] }],
    call: 'oauthPopup()',
    services: [],
    secrets: [],
    variables: [],
    packages: [],
    migration: false,
  }),
  cimd: recipe({
    id: 'cimd',
    imports: [
      { from: '@better-auth/cimd', names: ['cimd'] },
      {
        from: '@better-auth/cimd/node',
        names: ['fetchClientMetadataResource'],
      },
    ],
    call: 'cimd({ fetchClientMetadataResource })',
    services: [],
    secrets: [],
    variables: [],
    packages: ['@better-auth/cimd'],
    migration: false,
  }),
  'pikku-machine-user': recipe({
    id: 'pikku-machine-user',
    factory: 'pikkuMachineUser',
    imports: [{ from: '@pikku/better-auth', names: ['pikkuMachineUser'] }],
    call: 'pikkuMachineUser()',
    services: [],
    secrets: [],
    variables: [],
    packages: [],
    migration: true,
  }),
  'pikku-two-factor-policy': recipe({
    id: 'pikku-two-factor-policy',
    factory: 'pikkuTwoFactorPolicy',
    imports: [{ from: '@pikku/better-auth', names: ['pikkuTwoFactorPolicy'] }],
    call: 'pikkuTwoFactorPolicy({ variables, scopeService })',
    services: ['variables', 'scopeService'],
    secrets: [],
    variables: ['PIKKU_SIGN_IN_POLICY'],
    packages: [],
    migration: false,
  }),
  'pikku-ban': recipe({
    id: 'pikku-ban',
    factory: 'pikkuBan',
    imports: [{ from: '@pikku/better-auth', names: ['pikkuBan'] }],
    call: 'pikkuBan()',
    services: [],
    secrets: [],
    variables: [],
    packages: [],
    migration: true,
  }),
}
