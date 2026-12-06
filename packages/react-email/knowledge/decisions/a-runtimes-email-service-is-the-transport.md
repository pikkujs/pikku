---
type: decision
title: A runtime's email service is the transport
description: the project's template service wraps the emailService it is handed, because only the project can render its templates and pikku dev's must go on sending nothing
tags: emails, dev, services
---

# A runtime's email service is the transport

`pikku dev`, `pikku serve` and a generated local CLI pass a `LocalEmailService` to `createSingletonServices` as
`existingServices.emailService`, from the generated `pikku-local-services.gen.ts`. It logs and sends nothing. Only the
project's own code can render its React templates, so the project's template service takes that service as its delegate:

```ts
new TemplateEmailService(
  existingServices?.emailService ?? new LocalEmailService()
)
```

and lists `emailService` under `allowShadowedServices`, because it replaces a service it was handed.

Written the other way round, `existingServices?.emailService ?? new TemplateEmailService()`, the project's service is
never constructed under `pikku dev` and no template is rendered.

**What this rules out:** removing the injected `LocalEmailService` from the local services to get templates rendered. A
project that constructs a real provider would then send real mail from `pikku dev`.
