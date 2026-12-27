export const pikkuFunc = <In, Out>(config: {
  func: (services: any, data: In) => Promise<Out>
}) => config
