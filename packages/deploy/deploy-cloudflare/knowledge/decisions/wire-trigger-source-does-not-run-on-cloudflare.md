---
type: decision
title: wireTriggerSource does not run on Cloudflare, and the deploy plan warns instead of refusing
description: The Cloudflare deploy has no trigger-worker unit and neither its Worker entries nor its Node container entry start a trigger service, so a trigger source never subscribes; pikku deploy plan warns when a source has consumers
tags: [deploy, cloudflare, trigger]
---

# wireTriggerSource does not run on Cloudflare, and the deploy plan warns instead of refusing

A `wireTriggerSource` is a long-lived subscription that only a trigger worker
process opens (see core's "Trigger declaration is split from trigger source").
Nothing in the Cloudflare deploy provides that process:

- `DeploymentUnitRole` in `packages/deploy/deploy-core/src/manifest.ts` is
  `function | mcp | agent | channel | workflow | workflow-step`. There is no
  trigger-worker role, and the analyzer reads no trigger metadata.
- `wireConsumersAndTriggers` in `packages/deploy/deploy-cloudflare/src/deploy.ts`
  connects queue consumers and sets cron triggers, nothing else.
- The adapter's `target: 'server'` Node container entry
  (`generateServerEntrySource` in `adapter.ts`) boots `PikkuBunServer` and calls
  `server.start()`. It never calls `triggerService.start()` or
  `schedulerService.start()`, which the standalone adapter's entry does, so the
  container cannot host a trigger source either.

`wireTriggerWebhookSource` does run, because it lowers to an HTTP route
(`auth: false`) the analyzer already handles.

`buildBackend` in `packages/cli/src/functions/commands/deploy-backends.ts`
calls `unsupportedTriggerSourcesWarning`, which warns, for the `cloudflare`
provider only, when a name is both a trigger source (`sourceMeta` or
`listenerSources`) and a `wireTrigger` consumer. It is shared by `deploy plan`
and `deploy apply`.

**What this rules out:** refusing the deploy. A project may deploy a Worker for
its HTTP surface and run its trigger sources elsewhere (the standalone provider,
`pikku dev`), so the plan says what will not fire and carries on. It also rules
out presenting `wireTriggerSource` as portable: the docs and skills state it as
unsupported on Workers and point to webhook sources or a scheduled poll.
