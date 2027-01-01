import type { CoreUserSession, PikkuWire } from '../../src/types/core.types.js'
import {
  pikkuAuth,
  pikkuPermission,
  pikkuPermissionFactory,
  type CorePermissionGroup,
  type CorePikkuPermission,
} from '../../src/function/index.js'

export const machine: CoreUserSession = {
  userId: 'sync-id',
  serviceAccount: 'sync',
}
export const callerId: string = machine.userId
// @ts-expect-error A service account name alone cannot identify the caller.
export const missingIdentity: CoreUserSession = { serviceAccount: 'sync' }

// A factory receives a configuration object. Its guarded result can be
// called by the runner before a session exists.
const atMost = pikkuPermissionFactory<number>((max) =>
  pikkuPermission({
    skipWithoutSession: true,
    func: async (_, data, { session }) =>
      Boolean(session.userId) && data.books <= max,
  })
)
const byBranch = pikkuPermission(
  async (_, data, { session }) => session.orgId === data.branch
)
export const reserve: CorePermissionGroup = {
  member: [byBranch, atMost(3)],
  staff: [pikkuAuth(async (_, session) => Boolean(session.userId)), atMost(12)],
}

type Reader = CoreUserSession & { branch: string }
type Request = { books: number }
type Wire = PikkuWire<Request, never, false, Reader> & {
  desk: string
}
type Services = Parameters<CorePikkuPermission>[0]

export const check: CorePikkuPermission<Request, Services, Wire> =
  pikkuPermission<Request, Services, Wire>(async (_, data, wire) => {
    const reader: Reader = wire.session
    // @ts-expect-error The permission still receives the declared input.
    if (data.unknownField) return false
    return reader.branch === wire.desk && data.books > 0
  })
