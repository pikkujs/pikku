import { PikkuError, ProjectNotFound, PlainProblem } from './errors.js'

type Config = { func: (services: any, data: any) => Promise<unknown> }
const pikkuFunc = (config: Config): Config => config

class Conflict extends PikkuError {}

declare const db: { find(build: () => Error): Promise<unknown> }

export const direct = pikkuFunc({
  func: async () => {
    throw new ProjectNotFound('missing')
  },
})

export const viaFactory = pikkuFunc({
  func: async (services) => {
    return services.db.find(() => new Conflict('taken'))
  },
})

export const notPikku = pikkuFunc({
  func: async () => {
    try {
      return 1
    } catch (e) {
      throw e
    }
    throw new PlainProblem('x')
  },
})
