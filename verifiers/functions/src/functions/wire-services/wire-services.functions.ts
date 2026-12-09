import { pikkuSessionlessFunc } from '#pikku/function'

export const readsSingletonsOnly = pikkuSessionlessFunc<void, string>(
  async ({ logger }) => {
    logger.debug('reads a singleton service only')
    return 'singleton'
  }
)

export const readsWireService = pikkuSessionlessFunc<void, string>(
  async ({ requestStamp }) => requestStamp.id
)

export const auditedReadsSingletonsOnly = pikkuSessionlessFunc<void, string>({
  audit: true,
  func: async ({ greetingStore }) => greetingStore.greet('audit'),
})

const auditSetting = true

export const auditedThroughConstant = pikkuSessionlessFunc<void, string>({
  audit: auditSetting,
  func: async ({ greetingStore }) => greetingStore.greet('constant'),
})

const auditConfig = { audit: true }

export const auditedThroughSpread = pikkuSessionlessFunc<void, string>({
  ...auditConfig,
  func: async ({ greetingStore }) => greetingStore.greet('spread'),
})

export type Stamped = { greeting: string; stamp: string }

export const channelPlain = pikkuSessionlessFunc<void, Stamped>(
  async ({ greetingStore, requestStamp }) => ({
    greeting: greetingStore.greet('plain'),
    stamp: requestStamp.id,
  })
)

export const channelAudited = pikkuSessionlessFunc<void, Stamped>({
  audit: true,
  func: async ({ greetingStore, requestStamp }) => ({
    greeting: greetingStore.greet('channel'),
    stamp: requestStamp.id,
  }),
})

export const auditedWrites = pikkuSessionlessFunc<void, string>({
  audit: true,
  func: async ({ auditLog }) => {
    // A query id repeats between calls, as the audited database's does.
    await auditLog?.write({ type: 'verified', source: 'auto', queryId: 'q-1' })
    return 'written'
  },
})
