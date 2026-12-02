---
'@pikku/core': patch
---

The span of a call through the public RPC route (`POST /rpc/:rpcName`) is recorded for the function it dispatches to, not for the generated `rpcCaller`. Its name and `pikku.function.id` are the called function's, and it stays an `http` span on the route. Anything that counts or groups root spans by function (a metrics summary, a failures list) now sees `probeEcho` or `getBooking` rather than every call as `rpcCaller`. A name that is not a function keeps `rpcCaller`, so a made-up name opens no new function to count. `runPikkuFunc` takes `spanFunctionId` for this, and `openFunctionSpan` an optional `name`.
