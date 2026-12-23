import type {
  EmailService,
  EmailTemplateReference,
  SendEmailInput,
  SendEmailResult,
  SendHTMLEmailInput,
  SendTemplateEmailInput,
  SendTextEmailInput,
} from './email-service.js'
import { LocalEmailService } from './local-email-service.js'

/** What rendering an email gives: the subject line and both bodies. */
export interface RenderedEmail {
  subject: string
  html: string
  text: string
}

/** Renders a template reference into an email. The project's built emails supply it. */
export type TemplateRender<Ref extends EmailTemplateReference> = (
  ref: Ref
) => RenderedEmail | Promise<RenderedEmail>

/**
 * What a project's email service accepts: a text or HTML email as they are, or a
 * template that is one of the project's own (`Ref` is the union of their names
 * and data), so a template that does not exist, or the wrong data, does not
 * compile.
 */
export type TemplateEmailInput<Ref extends EmailTemplateReference> =
  | SendTextEmailInput
  | SendHTMLEmailInput
  | (Omit<SendTemplateEmailInput, 'template'> & { template: Ref })

/**
 * The type of the `messaging.email` a project declares. Generic over
 * `SendEmailInput` and narrowed in the parameter, or it stops being an
 * {@link EmailService}.
 */
export interface TypedEmailService<Ref extends EmailTemplateReference> {
  readonly templateType?: Ref
  send<T extends SendEmailInput>(
    input: T & TemplateEmailInput<Ref>
  ): Promise<SendEmailResult>
}

/**
 * A transport that renders templates itself. `pikku dev` passes one whose
 * `renderTemplate` reads the project's emails from where they are built, so an
 * edit shows on the next send. A {@link TemplateEmailService} prefers it to the
 * emails it was given.
 */
export interface TemplateRenderingEmailService extends EmailService {
  renderTemplate?: TemplateRender<EmailTemplateReference>
}

export type TemplateEmailServiceOptions<Ref extends EmailTemplateReference> = {
  /** Where the email goes once it is rendered; a {@link LocalEmailService} when left out. */
  delegate?: TemplateRenderingEmailService
  /** The language a template is rendered in when its reference names none. */
  defaultLocale?: string
} & (
  | {
      /** The project's built emails: the module that exports `renderEmail`. */
      emails: { renderEmail: TemplateRender<Ref> }
      render?: never
    }
  | { emails?: never; render: TemplateRender<Ref> }
)

/**
 * The email service of a project whose emails are templates: it renders a
 * template reference with the project's emails, and hands the result to the
 * transport (Resend, SES, SMTP, or the logging one `pikku dev` passes in).
 * Declare it as a {@link TypedEmailService} of the project's template references.
 *
 * Everything here is production code and reads no file: the project's built
 * emails are given in, and a transport that renders itself (see
 * {@link TemplateRenderingEmailService}) wins, which is how `pikku dev` shows an
 * edited email without a restart.
 *
 * ```ts
 * import * as emails from '@project/emails'
 * const emailService = new TemplateEmailService({ emails, delegate: existingServices?.messaging?.email })
 * ```
 */
export class TemplateEmailService<
  Ref extends EmailTemplateReference,
> implements TypedEmailService<Ref> {
  declare readonly templateType?: Ref
  private readonly delegate: TemplateRenderingEmailService
  private readonly defaultLocale: string
  private readonly render: TemplateRender<Ref>

  constructor(options: TemplateEmailServiceOptions<Ref>) {
    this.delegate = options.delegate ?? new LocalEmailService()
    this.defaultLocale = options.defaultLocale ?? 'en'
    this.render = options.render ?? options.emails!.renderEmail
  }

  async send<T extends SendEmailInput>(
    input: T & TemplateEmailInput<Ref>
  ): Promise<SendEmailResult> {
    if (!('template' in input) || !input.template) {
      return this.delegate.send(
        input as SendTextEmailInput | SendHTMLEmailInput
      )
    }

    const { template, ...message } = input as SendTemplateEmailInput & {
      template: Ref
    }
    const render =
      (this.delegate.renderTemplate as TemplateRender<Ref> | undefined) ??
      this.render
    const rendered = await render({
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
