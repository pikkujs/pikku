import {
  LocalEmailService,
  type EmailService,
  type SendEmailInput,
  type SendEmailResult,
  type SendHTMLEmailInput,
  type SendTemplateEmailInput,
  type SendTextEmailInput,
} from '@pikku/core/services'
import {
  renderEmail,
  type EmailLocale,
  type EmailTemplateRef,
} from '@pikku/example-field-service-emails'

export type ProjectEmailInput =
  | SendTextEmailInput
  | SendHTMLEmailInput
  | (Omit<SendTemplateEmailInput, 'template'> & { template: EmailTemplateRef })

/** The app's email service: a template can only be one the emails package has, with its data. */
export interface ProjectEmailService {
  // generic over `SendEmailInput` and narrowed in the parameter, or it stops being an `EmailService`
  send<T extends SendEmailInput>(
    input: T & ProjectEmailInput
  ): Promise<SendEmailResult>
}

type GeneratedTemplateEmailServiceOptions = {
  delegate?: EmailService
  defaultLocale?: EmailLocale
}

export class GeneratedTemplateEmailService implements ProjectEmailService {
  private readonly delegate: EmailService
  private readonly defaultLocale: EmailLocale

  constructor(options: GeneratedTemplateEmailServiceOptions = {}) {
    this.delegate = options.delegate ?? new LocalEmailService()
    this.defaultLocale = options.defaultLocale ?? 'en'
  }

  async send(input: ProjectEmailInput): Promise<SendEmailResult> {
    if (!('template' in input) || !input.template) {
      return this.delegate.send(input)
    }

    const { template, ...message } = input
    const rendered = renderEmail({
      ...template,
      locale: template.locale ?? this.defaultLocale,
    })

    return this.delegate.send({
      ...message,
      headers: {
        ...message.headers,
        'x-pikku-email-template': template.name,
      },
      subject: message.subject ?? rendered.subject,
      html: rendered.html,
      text: rendered.text,
    })
  }
}
