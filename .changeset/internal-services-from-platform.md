---
'@pikku/inspector': patch
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
'@pikku/skills': patch
---

`pikku all` now reports PKU726, an error, when an app's `pikkuServices` builds a service behind a `CoreSingletonServices` key (`content`, `queueService`, `cache`, `workflowService`, …). That backend comes from the host's platform services module (`pikkuPlatformServices`). The factory may hand on the host's (`content: existingServices.content`), wrap the host's own service for the key (`new TypedCacheService(existingServices.cache)`), or add services of its own.

- A fallback is flagged too: `existingServices?.queueService ?? new InMemoryQueueService()` is the app choosing a backend when the host did not.
- `config`, `logger`, `variables`, `secrets`, `schema` and `jwt` are exempt: no runtime passes them under `pikku dev` and `pikku serve`, so the app still builds them.
- Addon factories (`pikkuAddonServices`) are not checked.

The `pikku-service-backends` and `pikku-services` skills now show content, queue, workflow and lease backends in a platform services module.
