---
type: decision
title: A standalone binary exports telemetry only when its environment asks
description: The generated entry builds runtime telemetry from PIKKU_OTLP_* and passes the tracer to the logger, the database and the services
tags: deploy-standalone
---

# A standalone binary exports telemetry only when its environment asks

The entry builds `@pikku/otel` before the database and service factory. It
provides the logger, metrics and tracer. Applications that require `otlpLive`
also receive a live feed backed by the local event hub. The feed can run without
an exporter. `OTEL_EXPORTER_OTLP_ENDPOINT` or `PIKKU_OTLP_ENDPOINT` enables
HTTP export. Non-serve commands pass `PIKKU_TELEMETRY=0`. Remote destinations
require HTTPS and `PIKKU_OTLP_ALLOW_REMOTE=1`. Invalid settings fail at boot.

`PIKKU_OTLP_HEADERS` applies to every signal; `PIKKU_OTLP_{TRACES,LOGS,METRICS}_HEADERS`
add to one. GreptimeDB wants `x-greptime-pipeline-name=greptime_trace_v1` on traces
only (logs reject it with a 400), so that header belongs on the traces variable.
Process metrics and an OTLP log sink are wired in the entry; shutdown flushes them
in `afterStop`.
