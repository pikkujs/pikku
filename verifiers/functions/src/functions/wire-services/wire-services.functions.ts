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

export const auditedWrites = pikkuSessionlessFunc<void, string>({
  audit: true,
  func: async ({ auditLog }) => {
    // A query id repeats between calls, as the audited database's does.
    await auditLog?.write({ type: 'verified', source: 'auto', queryId: 'q-1' })
    return 'written'
  },
})
