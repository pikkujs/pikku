---
name: pikku-analytics
description: >-
  Track and measure what people do: track this, measure, how many, a funnel, analytics. defineAnalyticsEvents, `analytics.record`, usePikkuAnalytics, `POST /analytics`. Open before writing any tracking code.
installGroups: [core]
---

# Pikku Analytics

What to reach for and why. For how to call it, run this once: `pikku doc defineAnalyticsEvents usePikkuAnalytics AnalyticsLog`.

For browser ingestion, check `scaffold.analytics` in `pikku.config.json`.
If missing or `false`, run `pikku enable analytics` from the project root. Keep existing
origin restrictions. Server-side recording alone needs no browser endpoint.

Declare the requested events in the project's exported `defineAnalyticsEvents`
const. Reuse an existing declaration and replace only unused placeholders.
An undeclared name fails the build. Run `pikku all`. For local SQLite, run
`pikku db generate`, review the migrations and apply them with `pikku db migrate`.

In React, reuse the app's `PikkuProvider`. Add
`analytics: createAnalytics<AnalyticsEvent>({ endpoint })` to its Pikku
instance if missing. Point `endpoint` at the generated ingest route. Include
`globalHTTPPrefix` once. For example, with `/api` the route is `/api/analytics`.
Without a prefix it is `/analytics`. Use
`createAnalytics` and `usePikkuAnalytics` from `@pikku/react`, with the generated
`AnalyticsEvent` type. In a component, `const analytics = usePikkuAnalytics<AnalyticsEvent>()`
gives you `analytics.event(name, props)`. For the sample `page_viewed` event,
use the route pattern as `path` to keep IDs and query strings out. Verify that
one navigation records one event.

## The rules

**Measure outcomes, not clicks.** `order_placed` answers a question; `button_clicked` does not. A funnel is one declared event per step.

**Record where the result is known.** That is usually the function that made it happen, after the work succeeded: `analytics.record({ name: 'order_placed', amount })`. A browser or ad blocker cannot drop it. Use a screen only for what only the browser knows, such as a page view: `useAnalytics().event('page_viewed', { path })`, which `pikku all` generates into the backend SDK (`@sdk/<backend>/pikku-product.gen`) once the app declares events and sets `scaffold.analytics`. Import it from there; do not write a binding file. Never record one outcome in both places: it counts twice.

**Props stay low-cardinality.** A prop is something to group by: a plan, a currency, a step, an amount. No ids, no free text, no URLs carrying ids.

**Nothing personal, and no identity in props.** No user id, email or name. Pikku stamps who it was from the session, on both paths, and a client cannot set it: the ingest answers 422 to a prop that was not declared. Signed-out events have no user.

**Never build a tracker.** No third-party snippet or script tag, no hand-written table of events, no `fetch` to anywhere else. Where events go is decided by Pikku for each environment.

**It is not a record of truth.** Recording is best effort. Money and compliance belong in a table or `auditLog`.

## When it does not work

- `usePikkuAnalytics needs an analytics client`: `createPikku` makes no client. Add `analytics: createAnalytics<AnalyticsEvent>({ endpoint })` to the instance given to `PikkuProvider`.
- `/analytics` answers 404: check the declaration and generated routes. If the app needs browser ingestion, follow the setup above.
- 403 from `/analytics`: the screen's origin is not allowed. Add it to `CORS_ORIGINS`.
- A deployed app refuses to start with `analytics sinks are registered, but the app declares no analytics events`, or `the bootstrap did not import analytics/pikku-analytics-meta.gen.ts`: the bundle was built without the declared events. Run `pikku all` (or the deploy) again so the bootstrap imports them; do not register a sink by hand to get past it.

## Seeing it

Studio's Metrics screen lists declared events before any has fired, and counts them on a published copy. Under `pikku dev`, events land in the `pikku_analytics_events` table with `name`, `source` and `user_id`.
