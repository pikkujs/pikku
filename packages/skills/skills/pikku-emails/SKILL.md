---
name: pikku-emails
description: >-
  Emails a Pikku app sends, whatever renders them: what an email is (a subject, HTML and text the project renders from typed data), sending it through EmailService and a provider such as Resend or SES, from a workflow step or an auth callback, per-language wording, and what pikku dev does with mail. Use for "send an email when ...", "which email provider", "translate the emails". For an email the project writes in React, use pikku-react-email.
installGroups: [core]
---

# Pikku Emails

An email is rendered first and sent second. `messaging.email.send` takes a `subject` with `text`, `html` or both, and hands it to a provider. Pikku has no templates: it does not build, watch, list or render a project's emails.

## Where the content comes from

- **Plain text in the send.** Needs nothing else, and is right for a code, a link or a first version.
- **An email published in Appi.** It is written, translated and previewed there. The project pins one published version and gets a typed renderer for it.
- **A renderer of the project's own.** Any function that returns `{ subject, html, text }`. For React, see `pikku-react-email`. If the project has a `packages/emails`, read what is there before adding to it, and build it with its own `build` script: `pikku all` and `pikku dev` do not.

A `pikku.config.json` that still sets `emailTemplatesDir` is refused: move the emails to one of the three, then delete the key and the directory.

## Sending

```ts
await messaging.email.send({
  to: user.email,
  subject: 'Your sign-in link',
  text: `Sign in: ${url}`,
})

// with a renderer, spread what it returns
await messaging.email.send({
  to: user.email,
  ...welcome.render({ firstName: user.name, activationUrl: url }),
})
```

A `subject` after the spread wins over the rendered one. `cc`, `bcc`, `replyTo`, `headers` and `attachments` sit beside it. Every link is absolute. Render in the recipient's own language, passing the locale on each call: emails for different people render in one process, so never set a global one. Read the rendered `subject`, `html` and `text` before calling an email done; a typecheck says nothing about how it reads.

`messaging.email` is an `EmailService` the host passes in: `pikku dev` and `pikku serve` pass one that logs the recipients, subject and lengths and sends nothing (a host such as Appi may catch and show them instead: `createMessageCatcher` in its platform services module), a deployment passes its provider (Resend, SES, SMTP) from its platform services. Hand `existingServices.messaging` on, or add the app's messages to it: `messaging: { ...existingServices.messaging!, ...registry }`. An app that replaces it loses `messaging.email` (`PKU726`).

An email sent because something happened is a step in a `pikkuWorkflowFunc`, started with `rpc.startWorkflow`, even with one step, so a failed send shows and can retry. A function never sends one inline. An auth callback such as `sendMagicLink` runs inside the auth request: keep that endpoint synchronous and hand only the send to a workflow from the callback.

`EmailService.send` takes no idempotency key. A workflow retries a step, so where a retry must not resend an accepted message, have the project's service pass a stable key for that send to a provider that supports one.

`pikku doc email EmailAttachment` lists the attachment fields.

## Messaging

`messaging.email.send(input)` sends directly. There is no top-level email singleton.

For routed notifications, export `const mail = wireMessaging({ name: 'email', adapter: createEmailProvider(emailService) })`, where `emailService` is the provider's `EmailService`, from a dedicated module. Import `wireMessaging` from `#pikku/messaging` and `createEmailProvider` from `@pikku/core/messaging`. Use `messaging.email` in functions for direct delivery. Pass exported message declarations to `createMessaging({ messages: { incidentDeclared }, enqueue })`. A function that calls `messaging.send` to route between declared providers needs `dynamicServices: ['messaging']`. Each `defineMessage` takes an English name, description, Standard Schema and a default render function. Use a sanitized error summary and HTTP or HTTPS action links. The optional `messaging.email.register(incidentDeclared, data => incidentEmail.render(data))` overrides content only. Routed sends require configured delivery.

Enable runtime management with `scaffold.messaging`, a `messagingHost` created with `createMessagingHost`, and a durable scoped `MessageRouter`. Resolve the partition from authenticated membership. Apply `messagingSchema` for Kysely. Use revision-checked configuration, credential IDs and explicit grants. The optional MCP flag exposes viewer operations only. Use idempotency keys and inspect per-recipient delivery status. A delivery that did not arrive has a `reason` (`credential`, `recipient`, `unreachable`, …), a fixed code and never the provider's text. In your own provider, throw `new MessageNotSentError(reason)` from `@pikku/core/messaging` when it is certain that nothing was sent: the delivery is then `failed` and can be retried. Leave uncertain sends ambiguous. With independent provider confirmation, grant a human reviewer `messaging:reconcile` and call `reconcileMessageDelivery` with the delivery and target IDs, an opaque evidence ID and `accepted` or `rejected`. This records a final outcome without resending.
