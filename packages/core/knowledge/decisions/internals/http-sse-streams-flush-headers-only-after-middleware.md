---
type: decision
title: HTTP SSE streams flush headers only after middleware has run
description: SSE responses defer the header flush and register with the eventHub, at the cost of a stricter ordering the runner must preserve
tags: http
---

# HTTP SSE streams flush headers only after middleware has run

`executeRoute` in `packages/core/src/wirings/http/http-runner.ts` puts the
response into `'stream'` mode and sets the SSE content-type up front, but calls
`http.response.flushHeaders()` only after `runPikkuFunc` returns. Middleware runs
inside `runPikkuFunc`, and middleware is where CORS, auth and cookie headers are
set — flushing earlier would send the response head before those headers exist,
and they can never be added afterwards. `PikkuFetchHTTPResponse.createStream` in
`pikku-fetch-http-response.ts` enqueues a bare `:\n\n` comment frame on start for
the same reason on the client side: proxies and browsers do not surface the
stream until some body bytes arrive.

A subscribe function wired as an SSE route runs before the stream opens, so a
refusal is a real 401 or 403 and no stream is ever held. Once it returns, the SSE
channel is attached to the runtime's event hub distributor, wrapped in a minimal
object that satisfies `PikkuChannelHandler`, and subscribed to the returned topic.
That is what makes `eventHub.publish()` reach SSE subscribers and not just
WebSocket ones, and `channel.close` is rewrapped so the distributor detaches the
channel. On the delivery side the local backend treats a throwing `channel.send`
as a disconnect and detaches the channel — an SSE `ReadableStream` controller
that the browser has already abandoned throws rather than reporting closure.

**What this rules out:** hoisting `flushHeaders()` next to the other SSE header
calls; dropping the `:\n\n` priming frame as dead output; treating the event hub
registration as WebSocket-only bookkeeping; and letting delivery propagate a
send error instead of detaching the channel.

An open stream gets a `:` comment frame every `sseHeartbeatMs` (default 5 s, `0`
off), because Bun closes a connection after 10 s of silence and proxies do the
same. The response reports `onClose`, so Express, Fastify and uWS detach a
disconnected channel from the distributor like the fetch response does.

The fetch adapter writes a `data:` line for each line of a text payload.
A carriage return, line feed or CRLF starts a new line in that same event.
An empty final line preserves a trailing newline when the client joins the
data lines. Only the blank line after the last field ends the event.
