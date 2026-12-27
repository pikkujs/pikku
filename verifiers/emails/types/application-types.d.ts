import type {
  CoreConfig,
  CoreServices,
  CoreSingletonServices,
  CoreUserSession,
} from '@pikku/core/types'
import type { TypedEmailService } from '@pikku/core/services'
import type { EmailTemplateRef } from '@pikku/verifiers-emails-package'

export interface Config extends CoreConfig {}

export interface SingletonServices extends CoreSingletonServices<Config> {
  messaging: { email: TypedEmailService<EmailTemplateRef> }
}

export interface Services extends CoreServices<SingletonServices> {}

export interface UserSession extends CoreUserSession {}
