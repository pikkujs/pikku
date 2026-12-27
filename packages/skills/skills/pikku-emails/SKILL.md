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

`TemplateEmailService` from `@pikku/core/services` is the project's email service. It renders a template reference with the project's built emails and hands the result to the transport (Resend, SES, SMTP). Declare it typed, so only existing templates with their data can be sent, and give it the emails module:

```ts
// services.ts
import { TemplateEmailService } from '@pikku/core/services'
import * as emails from '@project/emails'

const emailService = new TemplateEmailService({
  emails,
  delegate: existingServices?.messaging?.email,
})
```

```ts
// application-types.d.ts
import type { TypedEmailService } from '@pikku/core/services'
import type { EmailTemplateRef } from '@project/emails'

export interface SingletonServices extends CoreSingletonServices<Config> {
  messaging: { email: TypedEmailService<EmailTemplateRef> }
}
```

`emails` is the module the emails package builds: its `renderEmail` (`EmailTemplateRef` in, `{ subject, html, text }` out). A `subject` on the send wins over the template's, a reference with no `locale` uses `defaultLocale` (`en`), and a plain text or HTML email goes to the transport untouched. What a runtime passes in as `existingServices.messaging.email` is only the transport (`pikku dev` and `pikku serve` pass one that logs and sends nothing), so pass it as `delegate` rather than taking it in place of yours. Under `pikku dev` that transport also renders: it carries a `renderTemplate` that reads the built emails again when they changed, which the service prefers to `emails`. Nothing in the project wires that, and production never has it.

```jsonc
// pikku.config.json: replacing a service the runtime passed in is deliberate here
{ "allowShadowedServices": ["messaging"] }
```

Leaving out `delegate` logs instead of sending. Using your own provider in place of the passed-in transport sends real mail from a local run, rendered by the built emails: that is your choice to make, and nothing here guards it.

An email sent because something happened is a step in a `pikkuWorkflowFunc`, started with `rpc.startWorkflow`, even with one step, so a failed send shows and can retry. A function never sends one inline. An auth callback such as `sendMagicLink` runs inside the auth request: keep that endpoint synchronous and hand only the send to a workflow from the callback.

`EmailService.send` takes no idempotency key. A workflow retries a step, so where a retry must not resend an accepted message, have the project's service pass a stable key for that send to a provider that supports one.

`pikku doc email EmailAttachment` lists the attachment fields.

## Messaging

When decorating the injected transport, return `messaging: Object.assign({}, existingServices?.messaging, { email: emailService })` from the singleton factory to keep the other injected providers. Send through `messaging.email.send(input)`. Keep the template reference union narrow for that project. The local transport is `existingServices.messaging?.email`. There is no top-level email singleton.

For routed notifications, export `const mail = wireMessaging({ name: 'email', adapter: createEmailProvider(emailService) })` from a dedicated module. Import `wireMessaging` from `#pikku/messaging` and `createEmailProvider` from `@pikku/core/messaging`. Use `messaging.email` in functions for direct delivery. Pass exported message declarations to `createMessaging({ messages: { incidentDeclared }, enqueue })`. A function that calls `messaging.send` to route between declared providers needs `dynamicServices: ['messaging']`. Each `defineMessage` takes an English name, description, Standard Schema and a default render function. Use a sanitized error summary and HTTP or HTTPS action links. The optional `messaging.email.register(incidentDeclared, data => ({ template: ... }))` overrides content only. Direct sends retain template typing. Routed sends require configured delivery.

Enable runtime management with `scaffold.messaging`, a `messagingHost` created with `createMessagingHost`, and a durable scoped `MessageRouter`. Resolve the partition from authenticated membership. Apply `messagingSchema` for Kysely. Use revision-checked configuration, credential IDs and explicit grants. The optional MCP flag exposes viewer operations only. Use idempotency keys and inspect per-recipient delivery status. Leave uncertain sends ambiguous. With independent provider confirmation, grant a human reviewer `messaging:reconcile` and call `reconcileMessageDelivery` with the delivery and target IDs, an opaque evidence ID and `accepted` or `rejected`. This records a final outcome without resending.
