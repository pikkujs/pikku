---
type: decision
title: Runtime telemetry uses the OpenTelemetry SDK
description: Hosts choose processors and readers at startup and inject the live feed through Pikku services
tags: core
---

# Runtime telemetry uses the OpenTelemetry SDK

`@pikku/otel` creates private SDK providers. The tracer uses the SDK's ID generator hook to preserve the trace and span IDs already on Pikku wires. The SDK owns batching and shutdown. With no consumers the runtime keeps a no-op tracer and the host logger.

The inspector identifies apps using `otlpLive`. The host installs `PikkuLiveRunsProcessor` before the first span and publishes updates through the event hub. The snapshot and stream share one stitcher. Analytics keeps its own event registry and maps.
