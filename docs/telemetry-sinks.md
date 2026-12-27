# Runtime telemetry and analytics

## OpenTelemetry

`pikku dev`, `pikku serve` and standalone binaries use `@pikku/otel`. Pikku owns the trace IDs already carried by wires, sampling decisions, attribute policy and live run views. The OpenTelemetry SDK owns batching, export, serialization and metric collection. With no destination, processor, reader or live subscriber configured, the runtime uses a no-op tracer and the original logger. `PIKKU_TELEMETRY=0` or `OTEL_SDK_DISABLED=true` disables the runtime integration.

### Export on Node and Bun

```sh
OTEL_SERVICE_NAME=checkout \
OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:4318 \
OTEL_BSP_MAX_QUEUE_SIZE=4096 \
OTEL_BLRP_MAX_QUEUE_SIZE=4096 \
OTEL_METRIC_EXPORT_INTERVAL=30000 \
pikku serve
```

- A base URL receives `/v1/traces`, `/v1/logs` and `/v1/metrics` over OTLP/HTTP protobuf. Set `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`, `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT` or `OTEL_EXPORTER_OTLP_METRICS_ENDPOINT` for exact URLs. A single signal URL works on its own. Studio's `PIKKU_OTLP_ENDPOINT` is also accepted as a base.
- Destinations default to loopback. Remote HTTPS requires `PIKKU_OTLP_ALLOW_REMOTE=1`. Supply headers via `OTEL_EXPORTER_OTLP_HEADERS` or the per-signal equivalent, using comma-separated `name=value` pairs with percent-encoded values.
- `OTEL_BSP_` for traces and `OTEL_BLRP_` for logs accept `MAX_QUEUE_SIZE`, `MAX_EXPORT_BATCH_SIZE`, `SCHEDULE_DELAY` and `EXPORT_TIMEOUT`. Durations are positive integer milliseconds. The SDK drops records when its queue fills. With metric export enabled, inspect `otel.sdk.processor.span.processed` and `otel.sdk.processor.log.processed` with `error.type=queue_full`.
- `PIKKU_OTLP_LOG_LEVEL` defaults to `info`. Structured fields and SQL text require separate opt-ins through `PIKKU_OTLP_LOG_FIELDS=1` and `PIKKU_OTLP_SQL_TEXT=1`.

Hosts embedding Pikku pass `spanProcessors`, `logProcessors`, `metricReaders` and optionally `publishRuns` to `createRuntimeTelemetry(env, options)` at startup. Supply the returned `tracer`, `logger`, `metrics` and optional `otlpLive` as services. Await `close()` on shutdown. The host owns the providers and leaves the process-wide OpenTelemetry providers alone.

### Cloudflare Workers

A platform service can supply `createWorkerTracer()` from `@pikku/otel/worker` with Node compatibility enabled. Completed spans go to `pikku.otlp.traces` via `node:diagnostics_channel` as OTLP/JSON bytes. Attach a Tail Worker to consume those events. It owns routing and delivery. The producer needs no collector credentials or background timer. Ordinary Worker logs and exceptions continue through the platform's tail events. This transport handles traces only.

## Analytics sinks

`AnalyticsEventSink` is an `AnalyticsService` with an optional `setMap`. The map is required and its keys are the event names the sink receives. An event not in the map does not go to that sink. With no sink registered, events go to the logger as before. In local dev the Kysely sink is registered for every declared event.

To register a sink for every event the app declares, read the names with `getDeclaredAnalyticsEvents()` from `@pikku/core/analytics`. The generated bootstrap registers them (`analytics/pikku-analytics-meta.gen.ts`), so this works in a bundle with no filesystem and no `metaService`, such as a Cloudflare Worker or a standalone binary. It throws if the bootstrap was not imported.

```typescript
existingServices.analyticsSinks.add(
  warehouse,
  Object.fromEntries(getDeclaredAnalyticsEvents().map((name) => [name, true]))
)
```

A Cloudflare worker and a standalone build call `assertAnalyticsSinksDeclared(analyticsSinks)` once the services are built: with a sink registered and no declared event, they refuse to start rather than drop every event.

## Stitching spans into runs with `@pikku/core/otlp/runs`

`createRunStitcher()` turns span start and end frames into runs: one run per trace, with hops, an outcome and a stamped event for every change. It is a pure state machine. It has no timers and never reads a clock: every call takes `nowMs`, and the caller sweeps on its own interval. `nowMs` is compared with span times (the health window uses a span's end time), so it must be unix milliseconds on the same clock as the spans: the wall clock live, the replayed span time when replaying.

The injected `otlpLive` service exposes `snapshot()`. The host connects the SDK processor to the Pikku event hub through `publishRuns`. A snapshot reflects every event through its `seq`. Buffer stream events during the read and apply only higher sequence numbers.

- **Events.** `run.started`, `run.hop` (a `start` and an `end` phase, and an `update` phase when late database spans change the hop's `db`: one update per hop, sent before the next other event, sweep or snapshot, however many spans arrived), `run.finished`, `run.failed`, `run.expired` and `health`. Every event has `seq` (rises by one) and `at` (the span's time in ms, not wall time). Events are plain JSON: no bigint.
- **Snapshot.** `snapshot(nowMs)` returns the open runs, up to 50 recent closed runs, the health window and the `seq` it reflects. A client subscribes first, fetches the snapshot, then applies events with a greater `seq`. Reconnect means fetching it again.
- **Views carry what events carry.** A `RunView` has the root span's `attributes` (entry wire, user id, as `run.started` carries them), `endedAt` (the `at` of its closing event, absent while open), `outcome` and `durationMs`. A `HopView` has the `attributes` of its latest event (the end frame's once it ended, else the start frame's), `kind`, `functionId`, `db` and `hadStart`. Views also carry the `seq` of their events (`RunView.startedSeq` and `closedSeq`, `HopView.startSeq` and `endSeq`), so a client that rebuilds from a snapshot can replay in exactly the stream's order. `hadStart` is true only when a start frame arrived and a `run.hop` start event was sent; a client that rebuilds from a snapshot replays a start phase only for those hops. A client that applies a snapshot and the later events ends in the same state as one that saw every event.
- **Attribute bounds.** Events and views carry the same bounded copy of a span's attributes. Default-deny: only the keys the OTLP exporter lets out (its allow-list, plus the `db.` prefix) are kept, so a custom attribute never reaches a browser. At most 64 entries, `pikku.*` keys first (the cap cannot drop `pikku.wire.type` or `pikku.user.id`), string values cut to 256 characters, keys over 128 characters and non-finite numbers dropped.
- **Roots.** With start frames the first span seen for a trace is the root at once, whether or not it has a parent: a queue worker in another process, or a request with a trusted inbound `traceparent`, has a foreign parent and is announced live, not after a wait. With ends only a span with a parent waits, because an end frame cannot tell a foreign parent from one not yet arrived: the root's own frame makes the root, else the earliest span whose parent never shows up becomes the root after `settleMs` (default 5 s), and nothing is emitted for the trace until then.
- **Database spans.** A span with `db.system` is folded into the nearest hop as a `DbSummary` (`count`, `totalMs`, `byOp` keyed `select booking`) and is never a hop. `repeated` appears only when spans carry `db.query.text`. A database span that ends after its hop's end was reported is counted in `dropped` (not in `count`) and announced by a `run.hop` `update` event.
- **Outcome.** `ok`, `error` or `denied`. `denied` is guessed from the error class (`ForbiddenError`, `UnauthorizedError`, ...) or an HTTP 401/403. A failing root ends `run.failed` and names the first failed hop. A failed boundary span (a failed publish) is a failure of the hop that was publishing even when the caller caught it: `run.finished` keeps `outcome: ok` but carries `failure` (that hop and the publish's error), the hop's own events keep their outcome, and its health sample counts as an error. If the publishing hop had already ended when the publish failed, its health sample is not amended.
- **Limits.** `maxOpenRuns` 1000, `maxSpansPerRun` 1000, `maxRetained` 50, `settleMs` 5000, `ttlMs` 120000, `healthWindowMs` 60000. `maxClosedTraces` 10000, `maxTotalSpans` 50000. A run with no activity for `ttlMs` ends `run.expired`. Eviction is by recency: the least recently seen open run expires when `maxOpenRuns` is hit, and the least recently seen closed run leaves retention past `maxRetained`; over `maxTotalSpans`, traces still waiting for a root go first. A trace still waiting for its root when `maxOpenRuns` evicts it is settled first (its best root is picked and what it holds is reported), so nothing already seen is lost silently; one dropped under `maxTotalSpans` pressure is dropped without a report, and neither is remembered as closed, so its later spans start a fresh run. A started run that is evicted expires, and its later spans are ignored. Span names, function ids and error names are cut to 256 characters, so health keys are bounded too. A span past `maxSpansPerRun` is ignored entirely (no event, view or health sample; its duplicates too).
- **Late spans.** A late database span does not refresh the closed run's recency (a flood cannot keep it from being evicted). A span that ends after its run closed links to its parent and is reported as a hop while the run is retained; it never opens a second run. Once a run leaves retention its trace id is kept in a bounded set (`maxClosedTraces`) and a late span of it is ignored; only past that bound is a very old trace treated as new.
- **Roles.** `classify(span)` returns `hop`, `boundary` (not shown, children hang off the nearest hop) or `db`. The default is `db` for `db.system`, `boundary` for a `producer` span (a queue publish, a schedule, a webhook send has no function of its own; the consumer that picks the job up is the hop, and it hangs off the nearest hop), otherwise `hop`.
- **Health.** Per function id: runs, errors, denied, average ms over the window, at most 1000 samples a function and 2000 keys. Samples may arrive in any order. Database spans and boundary spans are not keys; a failed boundary span (a failed publish) counts as an error against the hop that was publishing.
- **Feed start frames.** The SDK processor supplies both `onStart` and `onEnd`. With ends only, nothing is emitted for a trace until its root ends, so a run arrives as one burst; with start frames each hop emits its `start` phase the moment it opens, so a live view animates as the request runs. A sink that only has `exportSpans` still works, at the cost of that burst and of `hadStart: false` on every hop.
