import { pikkuSessionlessFunc } from '#pikku/function'
import { wireHTTP } from '#pikku/http'

// What the generated public `POST /rpc/:rpcName` route does.
export const callExposed = pikkuSessionlessFunc<{ rpcName: string }, unknown>({
  auth: false,
  func: async (_services, { rpcName }, { rpc }) =>
    rpc.exposed(rpcName as never, {} as never),
})

wireHTTP({
  method: 'post',
  route: '/exposed',
  func: callExposed,
  auth: false,
})
