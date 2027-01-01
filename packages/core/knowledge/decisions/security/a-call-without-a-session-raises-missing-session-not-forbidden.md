---
type: decision
title: A call without a session raises MissingSessionError, and a missing scope raises MissingScopeError
description: The function runner separates the no-session refusal from the scope and permission refusals, so a caller can tell a missing login from a denied grant
tags: core, errors, sessions, scopes
---

# A call without a session raises MissingSessionError, and a missing scope raises MissingScopeError

A caller may have no session. Once a provider supplies one, the caller needs a stable identity before the runner can evaluate grants, load user data or attribute an action. A session with scopes alone leaves those operations without an owner. A service account supplies its own user ID. A tenant, login ID or account name cannot substitute for it.

A missing required session raises `MissingSessionError`. A malformed session raises `InvalidSessionError` even on a sessionless function. Both answer 401. Authentication middleware can leave a request anonymous when it finds no usable login cookie. A sessionless function may then run anonymously.

Scope checks raise `MissingScopeError`. Permission checks raise `ForbiddenError`. Both decisions depend on the operation being requested. Neither should have to establish the caller's identity.

```decision
chosen: Every supplied session identifies its caller with a non-blank string userId.
rules-out:
  - Treating a role or a scope as a complete session
  - Inferring human identity or organization membership from a user ID
  - Reporting missing authentication as a failed permission
because: A stable identity lets handlers and audit records agree on who acted, including scheduled callers.
```
