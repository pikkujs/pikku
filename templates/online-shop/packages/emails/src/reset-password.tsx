import { ActionEmail } from './action-email.js'
import { appName } from './brand.js'
import { m } from './paraglide/messages.js'
import type { EmailLocale, EmailTemplates } from './types.js'

type Props = EmailTemplates['reset-password'] & { locale: EmailLocale }

export const subject = (locale: EmailLocale) =>
  m.reset_password_subject({ appName }, { locale })

export const ResetPassword = ({ email, resetUrl, locale }: Props) => (
  <ActionEmail
    locale={locale}
    preview={m.reset_password_preview({}, { locale })}
    heading={m.reset_password_heading({}, { locale })}
    intro={m.reset_password_intro({ email }, { locale })}
    action={m.reset_password_cta({}, { locale })}
    url={resetUrl}
    fallback={m.reset_password_fallback({}, { locale })}
    expiry={m.reset_password_expiry({}, { locale })}
  />
)
