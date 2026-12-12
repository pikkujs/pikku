import type { BetterAuthPlugin } from 'better-auth'

/** The plugin's id. */
export const MACHINE_USER_PLUGIN_ID = 'pikku-machine-user'

/**
 * Machine users: user rows that are programs, not people (a billing job, an
 * integration). They have no password and no sessions; they get in with API
 * keys they own, and a person owns each of them.
 *
 * The plugin only declares the two columns. Who may create one, and what it may
 * do, is decided by the `admin:users:machine` scope and the roles the machine
 * user is granted — nothing is enforced here.
 *
 * - `machineUser` marks the row. Never settable through a public sign-up
 *   (`input: false`).
 * - `machineOwnerId` is the person responsible for it; cleared if that person
 *   is deleted.
 */
export const pikkuMachineUser = (): BetterAuthPlugin => ({
  id: MACHINE_USER_PLUGIN_ID,
  schema: {
    user: {
      fields: {
        machineUser: {
          type: 'boolean',
          required: false,
          defaultValue: false,
          input: false,
        },
        machineOwnerId: {
          type: 'string',
          required: false,
          input: false,
          references: { model: 'user', field: 'id', onDelete: 'set null' },
        },
      },
    },
  },
})
