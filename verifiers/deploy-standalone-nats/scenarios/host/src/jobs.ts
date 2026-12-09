import { pikkuSessionlessFunc } from '#pikku/function'

export const enqueueJob = pikkuSessionlessFunc<
  { id: string },
  { queued: true }
>({
  auth: false,
  func: async ({ queueService }, { id }) => {
    await queueService!.add('jobs', { id })
    return { queued: true }
  },
})

export const processJob = pikkuSessionlessFunc<{ id: string }, void>({
  auth: false,
  func: async ({ logger, queueService, appResource }, { id }) => {
    logger.info(
      `HOST_VERIFIER job started ${id} queue=${queueService?.constructor.name}`
    )
    if (id === 'slow') await new Promise((resolve) => setTimeout(resolve, 3000))
    appResource.use(`job ${id}`)
    logger.info(`HOST_VERIFIER job done ${id}`)
  },
})

export type ServicesSeen = {
  queue?: string
  scheduler?: string
  hostTag?: string
  shared?: string
  sawFirst?: string
}

export const describeServices = pikkuSessionlessFunc<void, ServicesSeen>({
  auth: false,
  func: async ({
    queueService,
    schedulerService,
    hostTag,
    shared,
    sawFirst,
  }) => ({
    queue: queueService?.constructor.name,
    scheduler: schedulerService?.constructor.name,
    hostTag,
    shared,
    sawFirst,
  }),
})

export const tick = pikkuSessionlessFunc<void, void>({
  auth: false,
  func: async ({ logger }) => {
    logger.info('HOST_VERIFIER cron fired')
  },
})

/** A recurring task still running at SIGTERM: it must finish while the app's
 *  own services are up. */
export const slowTick = pikkuSessionlessFunc<void, void>({
  auth: false,
  func: async ({ logger, appResource }) => {
    logger.info('HOST_VERIFIER slow tick started')
    await new Promise((resolve) => setTimeout(resolve, 3000))
    appResource.use('slow tick')
    logger.info('HOST_VERIFIER slow tick done')
  },
})
