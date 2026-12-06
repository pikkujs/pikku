---
name: pikku-emails
description: >-
  Emails a Pikku app sends, whatever renders them: what an email is (a typed template name plus data, rendered to subject, HTML and text), sending it through EmailService and a provider such as Resend or SES, from a workflow step or an auth callback, per-language wording, sample data, and what pikku dev does with mail. Use for "send an email when ...", "which email provider", "translate the emails". For writing or styling the email itself, use pikku-react-email.
installGroups: [core]
---

# Pikku Emails

An email in a Pikku app is a template name with typed data. The project's `packages/emails` package renders it to `subject`, `html` and `text`, and the project's email service hands that to a provider. Nothing about the renderer leaks into the functions that send: the renderer today is React (`pikku-react-email`), and swapping it must not change what is below.

HTML templates in `emails/` and the CLI commands that compiled them are gone. A `pikku.config.json` that still sets `emailTemplatesDir` is refused: rewrite the templates (see `pikku-react-email`), then delete the key and the directory.

A project that already has a `packages/emails`, such as one created from a Pikku starter that ships it, may hold `magic-link`, `reset-password`, `invitation`, `receipt` or `welcome`: edit or delete what is there before writing a new one.

## Agent Operating Procedure

1. A project's emails live in its `packages/emails` workspace package: `renderEmail` turns a template name and its data into `subject`, `html` and `text`, and `samples` holds made-up data for each. How an email is written and built is the renderer's skill: today `pikku-react-email`, read it before editing a template.
2. Validate by calling `renderEmail` with the data in `samples` and reading `subject`, `html` and `text`. A typecheck says nothing about how it reads.
3. Send through the project's email service (below), never from a function inline.

## Sample data

`samples` is what an email is previewed with: tools list the emails by its keys and render each with its value, so an email without a sample does not show up. The type makes `tsc` ask for the new one. Use made-up values, never a real person's. The file's format is the renderer's (`pikku-react-email`).

## Wording

Wording lives in `messages/<locale>.json` and is called with the locale on every call: `m.key({ name }, { locale })`. Never call `setLocale`: emails for different people render in one process. A new language goes in `messages/`, `project.inlang/settings.json` and `EmailLocale`; pass the recipient's own language as `locale` on the send.

## Sending

The project's email service renders template sends and hands the result to a delegate (Resend, SES, SMTP). Type it so only existing templates, with their data, can be sent:

```ts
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
  type EmailTemplateRef,
  type RenderedEmail,
} from '@project/emails'

export type ProjectEmailInput =
  | SendTextEmailInput
  | SendHTMLEmailInput
  | (Omit<SendTemplateEmailInput, 'template'> & { template: EmailTemplateRef })

export interface ProjectEmailService {
  // generic over `SendEmailInput` and narrowed in the parameter, or it stops being an `EmailService`
  send<T extends SendEmailInput>(
    input: T & ProjectEmailInput
  ): Promise<SendEmailResult>
}

export class TemplateEmailService implements ProjectEmailService {
  constructor(
    private readonly delegate: EmailService = new LocalEmailService(),
    // `renderEmail` from the built package; the one that re-reads the build under `pikku dev` (see the Dev rendering section of `pikku-react-email`)
    private readonly render: (
      ref: EmailTemplateRef
    ) => RenderedEmail | Promise<RenderedEmail> = renderEmail
  ) {}

  async send(input: ProjectEmailInput): Promise<SendEmailResult> {
    if (!('template' in input) || !input.template)
      return this.delegate.send(input)
    const { template, ...message } = input
    const rendered = await this.render(template)
    return this.delegate.send({
      ...message,
      subject: message.subject ?? rendered.subject,
      html: rendered.html,
      text: rendered.text,
    })
  }
}
```

Declare `emailService: ProjectEmailService` in the project's `SingletonServices`. What a runtime passes in as `existingServices.emailService` is only the transport (`pikku dev` and `pikku serve` pass one that logs and sends nothing), so wrap it rather than taking it in place of yours:

```ts
const emailService = new TemplateEmailService(
  existingServices?.emailService ?? new LocalEmailService()
)
```

```jsonc
// pikku.config.json: replacing a service the runtime passed in is deliberate here
{ "allowShadowedServices": ["emailService"] }
```

`existingServices?.emailService ?? new TemplateEmailService()` is the wrong way round: under `pikku dev` nothing is rendered. Using your own provider in place of the passed-in transport sends real mail from a local run, rendered from source: that is your choice to make, and nothing here guards it.

An email sent because something happened is a step in a `pikkuWorkflowFunc`, started with `rpc.startWorkflow`, even with one step, so a failed send shows and can retry. A function never sends one inline. An auth callback such as `sendMagicLink` runs inside the auth request: keep that endpoint synchronous and hand only the send to a workflow from the callback.

`EmailService.send` takes no idempotency key. A workflow retries a step, so where a retry must not resend an accepted message, have the project's service pass a stable key for that send to a provider that supports one.

`pikku doc email EmailAttachment` lists the attachment fields.
