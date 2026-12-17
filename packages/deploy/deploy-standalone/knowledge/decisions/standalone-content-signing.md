---
type: decision
title: Local content keys belong to a deployment
description: A runtime secret lets private links survive a release swap while keeping separate stages independent
tags: content, secrets
---

# Local content keys belong to a deployment

The same binary can serve several stages. Each stage keeps its own files and
signing key across restarts, upgrades and rollbacks. Embedding the key would
give every copy the same authority. Generating it at startup would invalidate
links every time a server restarted.

The standalone entry loads `PIKKU_CONTENT_SIGNING_KEY` after command dispatch
and platform initialization. The platform secret service controls the lookup
when present. With no platform secret service the runtime uses
`LocalSecretService`. An unavailable or invalid key stops the local store
before the server listens. A platform supplying its own content service owns
its routes, so the entry skips both the key lookup and the local HTTP mount.

The entry passes the key to `LocalContent`, which also verifies for the HTTP
handler. Replacing the key
and restarting every replica invalidates outstanding uploads and private reads.
Public files remain public. Migrations and builds need no signing key.

A desktop sidecar is the one case that generates the key. Its shell has no
secret to hand down, and requiring one would stop the whole window from opening.
The key is written to the installation's data directory, so it survives restarts
and upgrades. It lives in the server rather than the shell because `lib.rs`
belongs to the user after `init`, so a change there would miss existing apps.
