export const pikkuSessionlessFunc = <In, Out>(config: {
  func: (services: any, data: In) => Promise<Out>
}) => config

export const wireHTTP = (_config: {
  method: string
  route: string
  auth?: boolean
  func: unknown
}) => {}

export const wireQueueWorker = (_config: { name: string; func: unknown }) => {}
