# @pikku/fetch

Type-safe fetch client for Pikku. Routes, params and response bodies are
checked against your generated HTTP wirings, so a typo is a compile error.

## Install

```bash
npm install @pikku/fetch
```

## Usage

```typescript
import { pikkuFetch } from '@sdk/api/pikku-fetch.gen.js'

pikkuFetch.setServerUrl('https://api.example.com')

const todo = await pikkuFetch.get('/todo/:id', { id: '123' })
```

Generate the client with `npx pikku`. `PikkuFetchError` carries the status and
parsed error payload.

## Refresh a live view when its stream opens

A change can land between the initial snapshot and the start of an SSE subscription.
Pass a fourth callback to refresh once the response has a readable body, before
the first event arrives.

```typescript
const subscription = pikkuFetch.subscribeToSSE('/updates', refresh, onError, refresh)
```

Call `subscription.close()` when the view is disposed. Closing before the response
arrives suppresses the opening callback.

## Docs

https://pikku.dev/docs
