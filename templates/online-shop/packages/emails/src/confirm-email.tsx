import { ActionEmail } from './action-email.js'
import { appName } from './brand.js'
import { m } from './paraglide/messages.js'
import type { EmailLocale, EmailTemplates } from './types.js'

type Props = EmailTemplates['confirm-email'] & { locale: EmailLocale }

export const subject = (locale: EmailLocale) =>
  m.confirm_email_subject({ appName }, { locale })

export const ConfirmEmail = ({ email, confirmUrl, locale }: Props) => (
  <ActionEmail
    locale={locale}
    preview={m.confirm_email_preview({}, { locale })}
    heading={m.confirm_email_heading({}, { locale })}
    intro={m.confirm_email_intro({ appName, email }, { locale })}
    action={m.confirm_email_cta({}, { locale })}
    url={confirmUrl}
    fallback={m.confirm_email_fallback({}, { locale })}
    expiry={m.confirm_email_expiry({}, { locale })}
  />
)
