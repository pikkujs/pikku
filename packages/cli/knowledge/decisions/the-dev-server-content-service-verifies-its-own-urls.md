---
type: decision
title: The dev server's content service verifies its own signed URLs
description: DevServerOptions.localContent is the LocalContent that signed the URLs; the transport asks it to verify them, falling back to the singleton content service, and answers 403 when neither can
tags: cli, dev-server, content, signed-urls
---

# The dev server's content service verifies its own signed URLs

`DevServerOptions.localContent` is the `LocalContent` the CLI built. The node and
Bun runners forward it to the transport, which calls `verifySignedURL` on it and
falls back to `singletonServices.content`. With neither, the transport logs the
misconfiguration once and refuses the request with a 403.

The CLI gives that `LocalContent` the `PIKKU_CONTENT_SIGNING_KEY` secret and
stops when it is missing.

Signed-URL verification in general is described in [signed content URLs bind the request path](../../../core/knowledge/decisions/security/signed-content-urls-bind-the-request-path.md).

**What this rules out:** a signing service separate from the content service, and
dropping the `localContent` forward in a runner.
