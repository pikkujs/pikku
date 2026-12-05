// The backend imports these, so this file stays plain TypeScript: no JSX, no paraglide.

/** Every email the app can send, and the data each one needs. */
export type EmailTemplates = {
  'confirm-email': { email: string; confirmUrl: string }
  'reset-password': { email: string; resetUrl: string }
}

export type EmailName = keyof EmailTemplates

export type EmailLocale = 'en'

export type EmailTemplateRef<N extends EmailName = EmailName> = {
  [K in N]: { name: K; locale?: EmailLocale; data: EmailTemplates[K] }
}[N]

export type RenderedEmail = { subject: string; html: string; text: string }
