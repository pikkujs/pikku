export const pikkuSessionlessFunc = <In, Out>(config: {
  func: (services: any, data: In) => Promise<Out>
}) => config

export const wireHTTP = (_config: {
  method: string
  route: string
  auth?: boolean
  func: unknown
}) => {}

