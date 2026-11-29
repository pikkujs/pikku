import type {
  CoreConfig,
  CoreServices,
  CoreSingletonServices,
  CoreUserSession,
} from '@pikku/core/types'

export interface Config extends CoreConfig {}

export interface SingletonServices extends CoreSingletonServices<Config> {
  appResource: { use(what: string): string }
  /** Returned by the stacked host modules in host/, when they are used. */
  hostTag?: string
  shared?: string
  sawFirst?: string
}

export interface Services extends CoreServices<SingletonServices> {}

export interface UserSession extends CoreUserSession {}
