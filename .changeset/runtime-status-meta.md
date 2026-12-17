---
'@pikku/core': patch
'@pikku/cli': patch
'@pikku/inspector': patch
'@pikku/kysely': patch
'@pikku/addon-admin': patch
'@pikku/skills': patch
'@pikku/better-auth': patch
---

Runtime facts for a Triggers and Chat screen, all additive. `pikku all` now writes `trigger/pikku-trigger-declarations-meta-verbose.gen.json` (`{ disabledTriggers, listenerSources }`, names only; a verbose file that `pikku dist` ships like the others) because the runtime meta leaves out a `disabled` trigger and a `wireTriggerSource` whose function is not a named one; `LocalMetaService.getTriggerDeclarationsMeta()` reads it, and the inspector state now keeps both lists through `serializeInspectorState`. With a `triggerSourceStore`, the trigger runner records each listener's `state`, `startedAt`, `lastFiredAt` and last error, and the gateway runner each gateway's `verifiedAt`, `lastMessageAt` and last refusal, through four new optional `TriggerSourceStore` methods (`recordListenerStatus`, `listListenerStatuses`, `recordGatewayStatus`, `listGatewayStatuses`); `lastFiredAt` and `lastMessageAt` are written at most once per 30 seconds, and an app with no store, or a store without the methods, records nothing. `KyselyTriggerSourceStore` keeps them in two new tables (`pikku_listener_status`, `pikku_gateway_status`, schema `runtime-status`: run `pikku db generate`), and keeps working without them until migrated. The admin addon gains `admin:triggerListenerStatus` and `admin:triggerDeclarations` (`admin:triggers:read`) and `admin:gatewayStatus` under the new `admin:gateways:read` scope. `admin:triggerSourceList` is unchanged. The gateway runner records a refusal thrown from `verifyWebhook` (a forged Slack POST) as `rejected`, counts a request the adapter let through as verification evidence, debounces refusals, never records a bare GET probe, caps writes in flight and gives `flush()` a 2 second deadline; the Kysely store only moves its timestamps forward and retries the status-table check instead of switching status off for good. `ADMIN_SCOPE_TREE` in `@pikku/better-auth` now matches `@pikku/addon-admin`'s tree (adds `admin:gateways:read`, `virtualUsers.run` and `virtualUsers.schedule`).
