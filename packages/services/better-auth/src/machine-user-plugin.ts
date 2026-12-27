import { APIError } from 'better-auth/api'
import type { BetterAuthPlugin } from 'better-auth'

/** The plugin's id. */
export const MACHINE_USER_PLUGIN_ID = 'pikku-machine-user'

/**
 * Machine users represent programs. Existing machine users have a human
 * owner. Opting into service accounts adds a unique stage-local name and
 * prevents interactive sign-in for those accounts.
 *
 * - `machineUser` marks the row. Never settable through a public sign-up
 *   (`input: false`).
 * - `machineOwnerId` is the person responsible for it; cleared if that person
 *   is deleted.
 */
export const pikkuMachineUser = (
  options: { serviceAccounts?: boolean } = {}
): BetterAuthPlugin => ({
  id: MACHINE_USER_PLUGIN_ID,
  init(ctx) {
    if (!options.serviceAccounts) return
    return {
      options: {
        databaseHooks: {
          session: {
            create: {
              async before(session) {
                const user = await ctx.adapter.findOne<{
                  serviceAccountName?: string
                }>({
                  model: 'user',
                  where: [{ field: 'id', value: session.userId }],
                })
                if (user?.serviceAccountName != null) {
                  throw new APIError('FORBIDDEN', {
                    message: 'Service accounts cannot sign in',
                  })
                }
              },
            },
          },
        },
      },
    }
  },
  schema: {
    ...(options.serviceAccounts
      ? {
          serviceAccountClient: {
            fields: {
              clientId: {
                type: 'string' as const,
                required: true,
                unique: true,
                input: false,
              },
              clientRecordId: {
                type: 'string' as const,
                required: true,
                input: false,
              },
              userId: {
                type: 'string' as const,
                required: true,
                input: false,
                references: {
                  model: 'user',
                  field: 'id',
                  onDelete: 'cascade' as const,
                },
              },
              boundAt: { type: 'date' as const, required: true, input: false },
            },
          },
        }
      : {}),
    user: {
      fields: {
        ...(options.serviceAccounts
          ? {
              serviceAccountPolicy: {
                type: 'string' as const,
                required: false,
                input: false,
                returned: false,
              },
              serviceAccountName: {
                type: 'string' as const,
                required: false,
                input: false,
                returned: false,
                unique: true,
              },
            }
          : {}),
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
