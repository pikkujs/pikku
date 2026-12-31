import { hasScopes } from '@pikku/core/scope'
import type { Logger } from '@pikku/core/services'
import type { ScopeService } from '@pikku/core/services'
import type { CoreServices } from '@pikku/core/types'

/** The umbrella grant: holding it satisfies every scope beneath it. */
export const ADMIN_SCOPE_ROOT = 'admin'

/**
 * The console operator root, held by sessions Pikku Studio signs for an app.
 *
 * A separate tree from `admin` on purpose: administering the application and
 * operating it from Studio are different questions, so holding one never
 * implies the other. Nothing in this repository declares the tree; it is
 * treated as an operator scope wherever operators are told apart from users.
 */
export const CONSOLE_SCOPE_ROOT = 'pikku:console'

/**
 * The scope ids this package's own gates check.
 *
 * Declared here so a host never has to spell them out as bare strings, and so
 * the tree an app must `defineScope` is discoverable from one place. Every one
 * hangs off the `admin` root, which means a single `admin` grant covers the
 * lot — pikku's parent-grant rule makes it the direct replacement for what
 * better-auth's `admin()` plugin expressed as `role === 'admin'`, without a
 * column that has to be kept in step with the grants it is checked against.
 */
export const ADMIN_SCOPES = {
  /** Act as another user via the impersonation header. */
  impersonate: 'admin:impersonate',
  /** Bind a `type: 'singleton'` credential on behalf of every user. */
  credentialsLink: 'admin:credentials:link',
  /** Read the user directory. */
  usersList: 'admin:users:list',
  /** Create a user out of band, bypassing the sign-up flow. */
  usersCreate: 'admin:users:create',
  /** Ban and unban users. */
  usersBan: 'admin:users:ban',
  /** Delete a user along with their sessions and accounts. */
  usersRemove: 'admin:users:remove',
  /** Revoke a user's sessions, signing them out everywhere. */
  usersSessions: 'admin:users:sessions',
  /** Set a user's password out of band. */
  usersPassword: 'admin:users:password',
} as const

/**
 * The scope roots an operator is granted on the stage it signs into.
 *
 * `admin` covers this package's own gates, but not a tree an app declares
 * beside it: pikku's parent-grant rule only walks *down* from a root that is
 * held. The virtual-user scaffold declares `virtualUser` as its own root
 * precisely so a role can carry `virtualUser:run` without also implying
 * administration — which leaves the operator who signs in to start a run
 * refused by the one function the operator sign-in exists to reach.
 *
 * Listed rather than collapsed to `*`, which would make every operator a
 * superuser on every app for the sake of one function. A root the app does not
 * declare is skipped rather than stored, so an app with no virtual users is
 * never left holding a grant nothing can explain.
 */
export const OPERATOR_SCOPE_ROOTS = [ADMIN_SCOPE_ROOT, 'virtualUser'] as const

/**
 * The `admin` scope tree the framework's gates check, ready to spread into a
 * host's own `defineScope({ ... })` call.
 *
 * Scopes are declared by the app, not the framework — the CLI extracts them
 * from `defineScope` by AST, so this is documentation-as-code rather than a
 * registration hook. `@pikku/addon-admin` declares the same tree, so an app
 * wiring that addon inherits it and need not repeat this.
 */
export const ADMIN_SCOPE_TREE = {
  admin: {
    displayName: 'Administration',
    description: 'Capabilities that act on the application as a whole',
    scopes: {
      impersonate: { description: 'Act as another user' },
      credentials: {
        description: 'Application-wide credentials',
        scopes: {
          link: { description: 'Bind a shared credential for every user' },
          read: { description: 'Read credential values and who holds them' },
          manage: { description: 'Set and delete credentials' },
        },
      },
      users: {
        description: 'The user directory',
        scopes: {
          list: { description: 'List and search users' },
          create: { description: 'Create users out of band' },
          ban: { description: 'Ban and unban users' },
          remove: { description: 'Delete users and all their data' },
          sessions: { description: "Revoke a user's sessions" },
          password: { description: "Set a user's password" },
          twoFactor: {
            description: "Unlock or reset a user's two-step sign-in",
          },
          keys: { description: "Create and revoke a user's API keys" },
          machine: {
            description: 'Create machine users and set who owns them',
          },
        },
      },
      orgs: {
        description: 'Organizations, their members and teams',
        scopes: {
          read: {
            description: 'View organizations, members, teams and invitations',
          },
          manage: {
            description:
              'Create organizations and teams, change members, invite and set limits',
          },
        },
      },
      apps: {
        description: 'OAuth apps that sign in through this application',
        scopes: {
          read: { description: 'View OAuth apps, their grants and tokens' },
          manage: {
            description:
              'Rotate secrets, revoke tokens, disable apps and set their owner',
          },
        },
      },
      signin: {
        description: 'How people sign in',
        scopes: {
          read: { description: 'View the sign-in setup and policy' },
          manage: { description: 'Change the sign-in policy' },
        },
      },
      secrets: {
        description: "The application's secrets",
        scopes: {
          read: {
            description: 'Read secret values and check whether one is set',
          },
          write: { description: 'Set and overwrite secret values' },
        },
      },
      variables: {
        description: "The application's variables",
        scopes: {
          read: { description: 'Read variable values' },
          write: { description: 'Set and overwrite variable values' },
        },
      },
      addons: {
        description: 'Addons wired into the application',
        scopes: {
          read: {
            description:
              'See which addons are wired and how each is configured',
          },
        },
      },
      scopes: {
        description: 'Authorization management',
        scopes: {
          read: {
            description: 'View declared scopes, roles, and who holds them',
          },
          manage: {
            description:
              'Create and delete roles, change their scopes, and grant roles to users',
          },
        },
      },
      flags: {
        description: 'Feature flags',
        scopes: {
          read: {
            description:
              'View declared feature flags, their rollout and their overrides',
          },
          manage: {
            description:
              'Switch a feature flag, set its rollout, and override it for one subject',
          },
        },
      },
      triggers: {
        description: 'Trigger sources',
        scopes: {
          read: {
            description:
              'View trigger sources, what they registered, and how their listeners are running',
          },
          manage: {
            description:
              'Set up and remove trigger sources with their providers',
          },
        },
      },
      messaging: {
        description: 'Messaging',
        scopes: {
          read: {
            description:
              'See when each messaging integration last verified, accepted a message, or refused a request',
          },
        },
      },
      schedules: {
        description: 'Scheduled tasks',
        scopes: {
          read: {
            description:
              'See when each scheduled task last ran, how it went, and when it runs next',
          },
        },
      },
      queues: {
        description: 'Background job queues',
        scopes: {
          read: {
            description:
              'See how many jobs are waiting, running and failed, and the recent ones',
          },
        },
      },
      webhooks: {
        description: 'Webhooks received from other services',
        scopes: {
          read: {
            description: 'See each received webhook and what became of it',
          },
          deliveries: {
            description: 'See each outgoing webhook delivery and its result',
          },
        },
      },
      workflows: {
        description: 'Workflow runs',
        scopes: {
          read: {
            description:
              "See workflow runs, their steps and history, and watch a run's progress",
          },
          manage: { description: 'Delete workflow runs' },
        },
      },
      agents: {
        description: 'AI agent conversations',
        scopes: {
          read: {
            description: 'See agent threads, their messages, runs and scores',
          },
          manage: { description: 'Delete agent threads' },
        },
      },
      virtualUsers: {
        description: 'Virtual users',
        scopes: {
          read: {
            description: 'See virtual-user runs, their steps and schedules',
          },
          run: { description: 'Send a virtual user on a run' },
          schedule: {
            description:
              'Decide that a virtual user keeps using the app on its own',
          },
        },
      },
      content: {
        description: 'Stored files',
        scopes: {
          read: {
            description:
              'See the stored files and their folders, and get a link to open one',
          },
          manage: { description: 'Delete stored files and folders' },
        },
      },
      graph: {
        description: 'Relationships between things',
        scopes: {
          read: {
            description:
              'See which relationships are stored, for whom, and what each one links',
          },
        },
      },
      rateLimits: {
        description: 'Rate limits',
        scopes: {
          read: {
            description:
              'See how many calls each route or tool refused, and when',
          },
        },
      },
      timeSeries: {
        description: 'Recorded readings over time',
        scopes: {
          read: {
            description:
              'See which time series hold readings, for whom, and every reading',
          },
        },
      },
      audit: {
        description: 'The audit trail',
        scopes: {
          read: {
            description:
              'Read the audit trail — every recorded action, and which user took it',
          },
        },
      },
    },
  },
}

/**
 * Whether `userId` holds every one of `required`, resolved through a
 * {@link ScopeService}.
 *
 * Resolves the caller's grants rather than reading `session.scopes`, because
 * the framework's own gates run *before* the pikku session is mapped — at
 * impersonation or credential-link time there is only better-auth's
 * `{ user, session }`.
 *
 * Fails closed. Without a `ScopeService` nothing can be granted, so nothing is
 * authorized; that denial is logged at `warn` because an app wiring an admin
 * capability with no ScopeService has a configuration bug, not a permissions
 * problem.
 *
 * @example snippet: betterAuthScopeGate
 */
export const resolvedUserHoldsScopes = async (
  userId: string | undefined,
  required: readonly string[],
  scopeService: ScopeService | undefined,
  logger?: Logger
): Promise<boolean> => {
  if (!scopeService) {
    logger?.warn(
      `better-auth: denying '${required.join("', '")}' — no ScopeService is registered, so no user can hold it`
    )
    return false
  }

  if (!userId) {
    return false
  }

  return hasScopes(required, await scopeService.resolveScopes(userId))
}

/**
 * {@link resolvedUserHoldsScopes} against the `ScopeService` registered on the
 * pikku singleton services.
 */
export const userHoldsScopes = async (
  userId: string | undefined,
  required: readonly string[],
  services: CoreServices
): Promise<boolean> =>
  resolvedUserHoldsScopes(
    userId,
    required,
    services.scopeService,
    services.logger
  )
