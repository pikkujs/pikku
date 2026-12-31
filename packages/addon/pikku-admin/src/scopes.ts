import { defineScope } from '#pikku/addon/scopes'

/**
 * The `admin` tree: every capability that acts on the application as a whole.
 *
 * A single `admin` grant covers the lot, because pikku's parent-grant rule
 * makes the root the direct replacement for what better-auth's `admin()` plugin
 * expressed as `role === 'admin'`.
 *
 * Deliberately not declared on this addon's `wireAddon` — `verifyScopes` is a
 * conjunction over the addon's scopes and the function's, so an addon-level
 * `admin` would force the root on a caller granted only `admin:users:list` and
 * make every leaf below pointless. Each function carries its own.
 *
 * pikku requires every declaration of a shared scope root to be identical, so
 * this must stay byte-identical to `ADMIN_SCOPE_TREE` in `@pikku/better-auth`.
 */
defineScope({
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
})
