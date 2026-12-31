---
'@pikku/addon-flow': patch
'@pikku/cli': patch
'@pikku/core': patch
'@pikku/harness': patch
'@pikku/react-email': patch
'@pikku/cloudflare': patch
'@pikku/uws-handler': patch
'@pikku/express-middleware': patch
'@pikku/fastify-plugin': patch
'@pikku/skills': patch
'@pikku/uws': patch
'@pikku/ai-vercel': patch
'@pikku/schema-ajv': patch
'@pikku/schema-cfworker': patch
---

Streamed agent reasoning reaches the client with its text; it arrived empty. A remote addon credential that is an object is refused instead of being sent as `[object Object]`. Binary data sent on an event stream is written as its text on every server. The Cloudflare workflow client rejects an unsupported call instead of throwing at once. The flow `groupBy` function accepts values such as `constructor` and tells objects apart. A missing schema validator is reported as an error with a stack. Every line of a text sent on an event stream stays in its one event on Express, Fastify and uws. Output read from a child process keeps letters that arrive in two pieces.
