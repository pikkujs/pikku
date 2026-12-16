---
'@pikku/core': patch
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
'@pikku/cli': patch
---

Preserve session state and start trigger subscriptions in local development. Give gateway handlers and webhook receivers separate spans, report waiting workflows without false errors, and use registered scorer keys for sampled agent evaluations. Report workflow names, run IDs and step IDs from the start of each step span. Record trigger subscription names and the virtual user session flag in telemetry. Apply outbound channel middleware to local WebSocket replies returned by handlers as well as messages sent explicitly. Restore the input and output contracts for remote channel capabilities in the Go and Rust inspectors.

Trace remote addon calls and reverse channel operations as client spans, retaining the registered addon namespace across protocols. Include remote functions in generated addon metadata and export the attention read and refresh helpers from the generated attention module.
