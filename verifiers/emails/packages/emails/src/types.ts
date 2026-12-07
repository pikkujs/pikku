export type EmailTemplates = {
  welcome: { name: string; appUrl: string }
}

export type EmailName = keyof EmailTemplates

export type EmailLocale = 'en'

export type EmailTemplateRef<N extends EmailName = EmailName> = {
  [K in N]: { name: K; locale?: EmailLocale; data: EmailTemplates[K] }
}[N]

export type RenderedEmail = { subject: string; html: string; text: string }
