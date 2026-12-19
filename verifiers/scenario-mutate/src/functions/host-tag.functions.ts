import { pikkuSessionlessFunc } from '#pikku/function'

/** What the spawned server's host supplied, or 'missing' when it supplied nothing. */
export const readHostTag = pikkuSessionlessFunc<
  { probe: true },
  { tag: string }
>({
  expose: true,
  auth: true,
  func: async ({
    hostTag,
  }: {
    hostTag?: { tag: string }
    logger?: unknown
  }) => ({
    tag: hostTag?.tag ?? 'missing',
  }),
})
