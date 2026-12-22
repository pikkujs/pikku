//~ name: messaging-whatsapp
//~ title: WhatsApp Business messaging (Meta Cloud API webhook) — inbound messages linked to app users
//~ when: The brief wants the app reachable over WhatsApp — a business number users message, a WhatsApp bot/assistant, order updates over WhatsApp. Business tier ONLY (Meta Cloud API webhook — deploys everywhere); never Baileys (personal-tier listener, does not deploy). Install first: `bun add @pikku/addon-whatsapp`.
//~ steps:
//~ PREREQS (do these first, they are not optional):
//~ 1. `bun add @pikku/addon-whatsapp` — ships the adapter, the Cloud API service,
//~    and the `WHATSAPP_CREDENTIALS` defineSecret (accessToken, phoneNumberId,
//~    verifyToken, appSecret). Because it is a defineSecret, the platform AUTOMATICALLY shows
//~    it as blocked-until-set in the project's Secrets dashboard and deploy gate —
//~    do NOT enumerate secret fields in chat, just build.
//~ 2. Migration — sender identities link to app users via a dedicated table
//~    (db/sqlite/NNNN-messaging-identity.sql at the PROJECT ROOT):
//~      CREATE TABLE messaging_identity (
//~        channel TEXT NOT NULL,
//~        external_id TEXT NOT NULL,
//~        user_id TEXT NOT NULL REFERENCES user(id),
//~        created_at TEXT NOT NULL DEFAULT (datetime('now')),
//~        PRIMARY KEY (channel, external_id)
//~      );
//~    Run `pikku db migrate` after writing it.
//~ 3. Register `<your public origin>` + the route below as the webhook URL in the
//~    Meta dashboard. Meta sends a GET challenge first; the adapter answers it
//~    automatically once WHATSAPP_CREDENTIALS is set.
import type { InboundMessage } from '@pikku/core/messaging'
import { wireMessaging } from '@pikku/core/messaging'
import {
  WhatsAppMessagingAdapter,
  WhatsappService,
  whatsappSecretsSchema,
} from '@pikku/addon-whatsapp'
import { pikkuSessionlessFunc } from '#pikku/function'

//~ HANDLER — a normal pikkuSessionlessFunc. The runner parses the Meta payload
//~ into a InboundMessage (senderId = the sender's phone number) BEFORE
//~ calling you; returning { text } auto-sends the reply back over WhatsApp.
//~ No zod input/output here — messaging handlers are wired by the runner, and the
//~ input type IS InboundMessage.
export const onWhatsAppMessage = pikkuSessionlessFunc({
  expose: false,
  description: 'Handle an inbound WhatsApp message',
  func: async ({ kysely, logger }, message: InboundMessage) => {
    const senderId = message.senderId
    const contactName = (message.metadata?.contactName as string | undefined) ?? senderId

    //~ LINK SENDER → APP USER. TWO POLICIES — the product brief decides which
    //~ (the planner asks when messaging is in scope). KEEP ONE, DELETE THE OTHER.
    const identity = await kysely
      .selectFrom('messagingIdentity')
      .select(['userId'])
      .where('channel', '=', 'whatsapp')
      .where('externalId', '=', senderId)
      .executeTakeFirst()

    let userId = identity?.userId

    //~ POLICY A — OPEN (message creates the user): first message from an unknown
    //~ number creates a data-only app user (no password/account row — same idea
    //~ as seeded users; they can later claim the account via the app's own flow).
    if (!userId) {
      const user = await kysely
        .insertInto('user')
        .values({
          //~ match the app's user schema/annotations — these are the Better Auth
          //~ defaults; the synthetic unique email marks a messaging-born user.
          id: crypto.randomUUID(),
          name: contactName,
          email: `whatsapp-${senderId}@messaging.invalid`,
          emailVerified: false,
          createdAt: new Date(),
          updatedAt: new Date(),
        })
        .returning(['id'])
        .executeTakeFirstOrThrow()
      await kysely
        .insertInto('messagingIdentity')
        .values({ channel: 'whatsapp', externalId: senderId, userId: user.id })
        .execute()
      userId = user.id
      logger.info(`whatsapp messaging: created user ${userId} for ${senderId}`)
    }

    //~ POLICY B — CLOSED (user must already exist): the app links numbers itself
    //~ (e.g. a "connect WhatsApp" screen inserting into messaging_identity, or an
    //~ admin doing it). Unknown sender → polite rejection, nothing created:
    // if (!userId) {
    //   return { text: 'This number is not registered. Please sign up in the app first.' }
    // }

    //~ DOMAIN LOGIC — everything below is the actual app: act on message.text
    //~ for the linked userId (create the order, answer the question, run the
    //~ agent...). Replace this echo with the brief's real behaviour.
    logger.info(`whatsapp messaging: ${userId} said ${message.text}`)
    return { text: `Got it, ${contactName}!` }
  },
})

//~ WIRING — in real code this lives in its own wires/messaging/whatsapp.wiring.ts
//~ (the handler above in its own *.function.ts). The adapter is a FACTORY
//~ (services) => adapter: it needs the Cloud API credentials, which only exist
//~ after boot; pikku resolves it lazily on the first webhook and caches it.
//~ Route is served at /api/messaging/whatsapp (messaging webhooks are auth:false
//~ and register GET (Meta challenge) + POST).
wireMessaging({
  name: 'whatsapp',
  type: 'webhook',
  route: '/messaging/whatsapp',
  adapter: async ({ secrets }) => {
    const creds = whatsappSecretsSchema.parse(
      (await secrets.getSecret('WHATSAPP_CREDENTIALS')).reveal(),
    )
    return new WhatsAppMessagingAdapter(
      new WhatsappService(creds),
      creds.verifyToken,
      creds.appSecret,
    )
  },
  func: onWhatsAppMessage,
  auth: false,
})

//~ PROACTIVE sends (outside a reply — e.g. from a workflow or cron): call the
//~ addon's `messagesSend` function via rpc like any other addon function
//~ (`rpc.invoke('messagesSend', { to, text })`), or use wire.messaging.reply inside
//~ the handler for multi-message replies. NEVER hand-roll fetch to
//~ graph.facebook.com.
