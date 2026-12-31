---
type: decision
title: Share Valkey functions and isolate each invocation
description: Counters can be reused during one atomic function because writes are staged until the result is encoded.
tags: [redis, valkey, atomic]
---

# Share Valkey functions and isolate each invocation

The [Valkey adapter](../src/valkey-atomic-store.ts) binds calls in the CLI's restricted Lua output when it installs a library. Only immutable helper functions are shared. Changing the CLI's quoting rules or store call syntax requires checking this binding step. The [binding tests](../test/valkey-atomic-store.test.ts) cover quoted strings that look like calls.

Counter reads are valid for one invocation. Valkey isolates the call, the CLI requires all guards to precede writes, and the adapter stages writes until the result is encoded and permissions have been checked. A successful typed read proves the key was compatible or absent. The first staged write fixes the type for subsequent writes. Two writes to the same hash field are rejected even when adjacent updates are batched.

The [cache verifier](../../../../verifiers/cache/test/test-atomic.ts) checks that two stock items require two counter reads and one hash write. It also checks that a duplicate item or a failed guard leaves stock unchanged.
