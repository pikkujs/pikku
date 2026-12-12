/**
 * Plain-English copy for each plugin recipe, written for an app owner rather
 * than a developer. Plain data, so the dependency-free `source-edit` entry can
 * carry it too.
 */
export interface AuthPluginCopy {
  /** Short name, e.g. "Organizations". */
  title: string
  /** One line on what it is. */
  line: string
  /** What it does for the app's users, in a sentence or two. */
  about: string
  /** What changes when it is switched on. */
  changes: {
    /** New screens in Studio. */
    studio?: string[]
    /** Tables it adds. */
    tables?: string[]
    /** Emails it sends. */
    emails?: string[]
    /** How sign-in changes for people. */
    signIn?: string
  }
  /** Other plugin ids it depends on. Secrets it needs are the recipe's `secrets`. */
  needsPlugins: string[]
  /** Things to think about before switching it on. */
  before: string[]
  /** What stops working when it is switched off. Its data is kept. */
  off: string[]
  /** Whether it lets anyone make an account or get in without being invited. */
  opensToAnyone?: boolean
  /** Option names Studio lets people change. */
  settings?: string[]
}

const KEPT = 'Its data is kept, so switching it back on restores it.'

export const AUTH_PLUGIN_COPY: Record<string, AuthPluginCopy> = {
  'magic-link': {
    title: 'Email sign-in links',
    line: 'People sign in by clicking a link sent to their email.',
    about:
      'No password needed: they enter their email and get a link. It also works as the invitation for people you add.',
    changes: {
      emails: ['A sign-in link'],
      signIn: 'People can sign in with an emailed link instead of a password.',
    },
    needsPlugins: [],
    before: ["Anyone who can read a person's email can sign in as them."],
    off: ['Sign-in links and invitations by link stop working.', KEPT],
  },
  'email-otp': {
    title: 'Email codes',
    line: 'People sign in or verify with a six-digit code sent by email.',
    about:
      'A short code replaces a password, and can also confirm an email address or reset a password.',
    changes: {
      emails: ['A one-time code'],
      signIn: 'People can sign in with a code from their email.',
    },
    needsPlugins: [],
    before: ['Codes expire after five minutes.'],
    off: ['Code sign-in, and code-based email checks, stop working.', KEPT],
  },
  username: {
    title: 'Usernames',
    line: 'People can sign in with a username as well as an email.',
    about: 'Each person can pick a unique username and use it to sign in.',
    changes: { signIn: 'A username field is added next to email.' },
    needsPlugins: [],
    before: ['Usernames must be unique.'],
    off: ['Signing in with a username stops working.', KEPT],
  },
  passkey: {
    title: 'Passkeys',
    line: 'People sign in with Face ID, Touch ID or a security key.',
    about:
      'Passkeys are safer than passwords and quicker to use on a phone or laptop.',
    changes: {
      tables: ['passkey'],
      signIn: 'People can add a passkey and sign in with it.',
    },
    needsPlugins: [],
    before: [
      'Passkeys belong to the website address, so changing the address needs a plan.',
    ],
    off: ['Signing in with a passkey stops working.', KEPT],
  },
  'phone-number': {
    title: 'Phone sign-in',
    line: 'People sign in with a code sent by text message.',
    about: 'Useful when people do not have, or do not want to use, an email.',
    changes: {
      signIn: 'People can sign in with their phone number and a texted code.',
    },
    needsPlugins: [],
    before: [
      'You need a text message service: until you connect one, codes are only written to the log.',
    ],
    off: ['Phone sign-in stops working.', KEPT],
  },
  anonymous: {
    title: 'Guest sessions',
    line: 'Visitors can use the app without making an account.',
    about:
      'A throwaway guest account is created for them, and can be turned into a real one later.',
    changes: {
      studio: ['A Guests count in People'],
      signIn: 'A "continue as guest" option appears.',
    },
    needsPlugins: [],
    before: [
      'Lets anyone in: anyone can get a guest account, even if sign-up is closed.',
    ],
    off: [
      'Guests can no longer start. Existing guests keep their accounts.',
      KEPT,
    ],
    opensToAnyone: true,
  },
  siwe: {
    title: 'Sign in with a wallet',
    line: 'People sign in by signing a message with their crypto wallet.',
    about: 'No email or password: a wallet proves who they are.',
    changes: {
      tables: ['walletAddress'],
      signIn: 'A "connect wallet" option appears.',
    },
    needsPlugins: [],
    before: ['Lets anyone in: a new wallet gets a new account automatically.'],
    off: ['Wallet sign-in stops working.', KEPT],
    opensToAnyone: true,
  },
  sso: {
    title: 'Company single sign-on',
    line: 'A company connects its own identity provider (Okta, Entra, ...).',
    about: 'People at that company sign in with their work account.',
    changes: {
      studio: ['A single sign-on page'],
      tables: ['ssoProvider'],
      signIn: 'Matching work emails are sent to their company login.',
    },
    needsPlugins: ['organization'],
    before: ['Each company needs to verify its email domain.'],
    off: ['Company sign-in stops working.', KEPT],
  },
  'generic-oauth': {
    title: 'Other sign-in providers',
    line: 'Sign in with any OpenID Connect provider (Keycloak, Auth0, ...).',
    about: 'Adds one extra "sign in with" button for a provider you choose.',
    changes: {
      signIn: 'A company sign-in button appears once the provider is set up.',
    },
    needsPlugins: [],
    before: ["You need the provider's address, client id and secret."],
    off: ["That provider's button stops working.", KEPT],
  },
  'one-tap': {
    title: 'Google One Tap',
    line: 'Google offers to sign people in with one tap.',
    about: 'People already signed in to Google can join with a single click.',
    changes: { signIn: 'A Google prompt appears on the sign-in page.' },
    needsPlugins: [],
    before: ['You need a Google client id.'],
    off: ['The Google prompt stops working.', KEPT],
  },
  'two-factor': {
    title: 'Two-step sign-in',
    line: 'A second proof after the password: an app code, a backup code or an emailed code.',
    about:
      'Protects accounts even when a password leaks. You choose who must use it.',
    changes: {
      studio: ['Two-step controls on each person', 'Who must use two-step'],
      tables: ['twoFactor'],
      emails: ['A two-step code'],
      signIn:
        'People who turn it on are asked for a code after their password.',
    },
    needsPlugins: [],
    before: [
      'Too many wrong codes lock two-step for a while; an admin can unlock it.',
    ],
    off: [
      'Two-step is no longer asked for, so those accounts are only as safe as their password.',
      KEPT,
    ],
    settings: ['accountLockout'],
  },
  'have-i-been-pwned': {
    title: 'Leaked password check',
    line: 'Refuses passwords that appear in known data breaches.',
    about:
      'Checks a new password against a public breach list without sending the password itself.',
    changes: {
      signIn: 'People are asked to pick another password if theirs has leaked.',
    },
    needsPlugins: [],
    before: ['Needs to reach the internet when a password is set.'],
    off: ['Leaked passwords are accepted again.'],
  },
  captcha: {
    title: 'Bot check',
    line: 'A Cloudflare check in front of sign-in, sign-up and password reset.',
    about: 'Keeps automated bots from guessing passwords or creating accounts.',
    changes: { signIn: 'People may see a short "are you human" check.' },
    needsPlugins: [],
    before: ['You need a Cloudflare Turnstile key.'],
    off: ['Sign-in is no longer protected against bots.'],
  },
  'last-login-method': {
    title: 'Last sign-in method',
    line: 'Remembers how each person last signed in.',
    about:
      'The sign-in page can say "you last used Google", and Studio shows it on each person.',
    changes: {
      studio: ['"Signed in with" on each person'],
      signIn: 'The sign-in page can highlight the method they used last.',
    },
    needsPlugins: [],
    before: [],
    off: ['"Signed in with" is no longer recorded or shown.', KEPT],
  },
  'multi-session': {
    title: 'Several accounts at once',
    line: 'One browser can stay signed in to more than one account.',
    about: 'People can switch between accounts without signing out.',
    changes: { signIn: 'An account switcher becomes possible.' },
    needsPlugins: [],
    before: [],
    off: ['People can no longer hold more than one account in a browser.'],
  },
  'device-authorization': {
    title: 'Sign in on another device',
    line: 'A TV or command line shows a code, and the person approves it on their phone.',
    about: 'For devices without a keyboard.',
    changes: {
      studio: ['Waiting device codes'],
      tables: ['deviceCode'],
      signIn: 'A device-approval page is needed in the app.',
    },
    needsPlugins: [],
    before: ['The app needs a page where people enter the code.'],
    off: ['Device sign-in stops working.', KEPT],
  },
  organization: {
    title: 'Organizations',
    line: 'Group people into companies or teams, each with its own members and roles.',
    about:
      'Each organization has owners, admins and members, can invite people by email and can have teams inside it.',
    changes: {
      studio: ['An Organizations page', 'Organizations on each person'],
      tables: ['organization', 'member', 'invitation', 'team', 'teamMember'],
      emails: ['An invitation'],
      signIn:
        'People can belong to organizations and pick the one they work in.',
    },
    needsPlugins: [],
    before: [
      "Changes how people's access works: they get a role inside each organization on top of their app roles.",
    ],
    off: [
      'Organizations, members, teams and invitations stop working in the app.',
      KEPT,
    ],
    settings: ['membershipLimit'],
  },
  scim: {
    title: 'Automatic user provisioning',
    line: "A company's identity provider creates and removes accounts for you.",
    about: 'When someone joins or leaves the company, their account follows.',
    changes: { studio: ['Provisioning connections'], tables: ['scimProvider'] },
    needsPlugins: ['organization'],
    before: ['Accounts can be created and removed by the connected provider.'],
    off: ['Provisioning stops. Accounts already created stay.', KEPT],
  },
  'api-key': {
    title: 'API keys',
    line: 'People and machine users get keys to call the app from scripts.',
    about:
      'A key stands in for a password for programs. Each can expire and be limited.',
    changes: {
      studio: ['API keys on each person', 'Machine users'],
      tables: ['apikey'],
    },
    needsPlugins: [],
    before: [
      'A key works until it is revoked or expires, so keep them secret.',
    ],
    off: ['Every API key stops working.', KEPT],
  },
  'oauth-provider': {
    title: 'Let other apps sign in with this one',
    line: 'This app becomes a sign-in provider (OAuth) for other apps and machines.',
    about:
      'Other apps can sign your people in, and machines can get tokens of their own.',
    changes: {
      studio: ['An Apps page'],
      tables: [
        'oauthClient',
        'oauthAccessToken',
        'oauthRefreshToken',
        'oauthConsent',
      ],
      signIn: 'A consent page asks people to approve other apps.',
    },
    needsPlugins: ['jwt'],
    before: ['The app needs a login page and a consent page.'],
    off: ['Other apps can no longer sign people in through this one.', KEPT],
  },
  jwt: {
    title: 'Signed tokens',
    line: 'Issues signed tokens other services can check.',
    about: 'Needed by the "sign in with this app" feature.',
    changes: { tables: ['jwks'] },
    needsPlugins: [],
    before: [],
    off: ['Tokens stop being issued.', KEPT],
  },
  bearer: {
    title: 'Token sign-in',
    line: 'Programs can send the session as a token instead of a cookie.',
    about: 'Lets apps that cannot use cookies talk to the sign-in system.',
    changes: {},
    needsPlugins: [],
    before: [],
    off: ['Token-based sign-in stops working.'],
  },
  'one-time-token': {
    title: 'One-time hand-off tokens',
    line: 'A short-lived token that moves a sign-in between apps or devices.',
    about: 'Used to continue a session somewhere else.',
    changes: {},
    needsPlugins: [],
    before: [],
    off: ['Hand-off links stop working.'],
  },
  'oauth-popup': {
    title: 'Sign-in in a popup',
    line: 'Sign in with a provider in a popup instead of leaving the page.',
    about: 'For apps embedded in other sites.',
    changes: {},
    needsPlugins: ['bearer'],
    before: [],
    off: ['Popup sign-in stops working.'],
  },
  cimd: {
    title: 'Self-described apps',
    line: 'Apps can identify themselves with a web address instead of registering.',
    about: 'How tools such as AI assistants connect without a manual signup.',
    changes: {},
    needsPlugins: ['oauth-provider'],
    before: ['Apps you have never heard of can ask to connect.'],
    off: ['Those apps can no longer connect.'],
    opensToAnyone: true,
  },
  'pikku-ban': {
    title: 'Pausing people',
    line: 'Pause a person so they cannot sign in, for a while or until you lift it.',
    about: 'Signs them out everywhere and blocks new sign-ins.',
    changes: { studio: ['Pause and resume on each person'] },
    needsPlugins: [],
    before: [],
    off: [
      'People can no longer be paused, and existing pauses stop applying.',
      KEPT,
    ],
  },
}
