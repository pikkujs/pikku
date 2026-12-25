---
"@pikku/core": patch
"@pikku/otel": patch
"@pikku/cli": patch
"@pikku/deploy": patch
"@pikku/deploy-standalone": patch
"@pikku/test": patch
---

Use the OpenTelemetry SDK for runtime traces, metrics and logs. Configure processors and readers at startup through @pikku/otel. Replace the OTLP sink registry with an injected live run feed and support Cloudflare Worker trace delivery over diagnostics channels.
