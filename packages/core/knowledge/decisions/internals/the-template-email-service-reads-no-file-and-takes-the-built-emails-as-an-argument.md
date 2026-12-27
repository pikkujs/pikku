---
type: decision
title: The template email service reads no file and takes the built emails as an argument
description: TemplateEmailService renders a template reference with an injected render or emails module and sends through the transport; pikku dev's transport may carry its own renderTemplate, which wins, so the reload lives with the dev tooling and never in core
tags: core, emails, services, dev
---

# The template email service reads no file and takes the built emails as an argument

Every project that sends templated emails had a copy of the same class: typed `send`, locale, subject precedence,
render, then the transport. It lives here now as `TemplateEmailService` (typed with `TypedEmailService<Ref>`, where `Ref` is
the union of the project's template references), because it is production runtime code that every such project ships.

- It renders with what it is given: `emails` (the module the project's emails package builds, anything with a
  `renderEmail`) or a `render` function. Core knows nothing of react-email or of how the emails were built.
- It reads no file and imports no module by path. So nothing in it can reach `node:fs` in a bundle for a worker, and
  there is no runtime guard to keep honest.
- A subject given on the send beats the rendered one, a reference without a `locale` takes `defaultLocale` (`en`), a text or HTML
  email passes to the transport untouched, and the transport gets an `x-pikku-email-template` header.

**How `pikku dev` shows an edited email.** Reloading a built file is dev tooling, and it does not belong in code every
deploy runs. `pikku dev` passes a `LocalEmailService` whose `renderTemplate` reads the project's built emails again when they
changed (`@pikku/react-email/dev`, found from the emails package). `TemplateEmailService` prefers its transport's
`renderTemplate` to the emails it was given. The project's wiring is one line, `new TemplateEmailService({ emails,
delegate: existingServices?.messaging?.email })`, and does not mention dev. It is an explicit property the runtime sets, not
a check for `LocalEmailService`: a transport is what carries it, so a test double or another runtime can too.

**What this rules out:** a reload, a file read or a dynamic import in core, a project copying the service, and core
depending on any email renderer.
