---
type: decision
title: Runtime telemetry delivery depends on the host
description: Node and Bun use SDK protobuf exporters while Cloudflare Workers publish OTLP JSON bytes to a diagnostics channel
tags: core
---

# Runtime telemetry delivery depends on the host

Node and Bun validate destinations before constructing SDK exporters. Loopback is the default and remote HTTPS needs explicit opt-in. The SDK owns buffering and reports queue drops via the configured meter provider.

Cloudflare Workers can finish an invocation before a background flush. The Worker entry point uses a simple processor and the SDK JSON serializer. A Tail Worker reads `pikku.otlp.traces`, derives stage routing from platform metadata and sends the records. The application has no ingestion token. See `docs/telemetry-sinks.md`.

Managed stages set `PIKKU_OTLP_OUTCOME_PRODUCER` to a fresh ID at each process launch. Workers share an ID per isolate. The tracer numbers terminal HTTP roots in completion order before the SDK queues them. Dropped records leave gaps. A skipped HTTP root stops numbering until restart. Recovery requires a separate roster and complete evidence from every producer.
