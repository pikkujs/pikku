import { hashToken } from '../../../classification/column-form.js'
import type { CoreUserSession } from '../../../types/core.types.js'
import type { ChannelStore, Channel } from '../channel-store.js'

/** Only authentication decides the login. A channel key cannot establish it. */
export function channelIdentity(session?: CoreUserSession) {
  if (
    !session?.userId ||
    typeof session.sessionId !== 'string' ||
    !session.sessionId.trim()
  )
    return
  const {
    userId,
    sessionId,
    orgId,
    serviceAccount,
    impersonated,
    virtualUser,
    readonly,
  } = session
  return JSON.stringify([
    userId,
    sessionId,
    orgId,
    serviceAccount,
    impersonated,
    virtualUser,
    readonly,
  ])
}

/** Claim in one conditional write, after the normal connect hook has succeeded. */
export async function claimChannel(
  store: ChannelStore,
  fresh: Channel,
  route: string | undefined,
  identity: string,
  ticket: string
) {
  const hash = (secret: string) =>
    hashToken(
      JSON.stringify([
        secret,
        identity,
        fresh.channelName,
        route,
        fresh.openingData,
      ])
    )
  const secret = crypto.randomUUID() + crypto.randomUUID()
  const resumeKeyHash = await hash(secret)
  const [id, proof] = ticket.split('.')
  if (
    id &&
    proof &&
    ticket === id + '.' + proof &&
    /^[a-zA-Z0-9_-]{1,128}$/.test(id)
  ) {
    const claimed = await store.updateChannel!(id, await hash(proof), {
      resumeKeyHash,
      resumeUntil: fresh.resumeUntil,
    })
    if (claimed) {
      const channel = await store.getChannel(id)
      if (
        channel.resumeKeyHash !== resumeKeyHash ||
        channel.pikkuUserId !== fresh.pikkuUserId
      )
        throw new Error('Channel ownership changed')
      return {
        resumed: true as const,
        id,
        secret,
        resumeKeyHash,
        subscriptions: channel.subscriptions ?? [],
      }
    }
  }
  await store.addChannel({ ...fresh, resumeKeyHash })
  return { resumed: false as const, id: fresh.channelId, secret, resumeKeyHash }
}
