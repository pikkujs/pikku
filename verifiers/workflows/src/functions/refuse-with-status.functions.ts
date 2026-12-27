import { pikkuSessionlessFunc } from '#pikku/function'

/** Refuses the way the HTTP transport does: an error that carries its status. */
export const refuseWithStatus = pikkuSessionlessFunc<
  { code: number },
  { ok: true }
>({
  title: 'Refuse With Status',
  func: async (_services, data) => {
    throw Object.assign(new Error(`refused with ${data.code}`), {
      status: data.code,
    })
  },
})
