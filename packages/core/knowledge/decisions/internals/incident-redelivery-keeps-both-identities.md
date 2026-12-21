---
type: decision
title: Incident redelivery keeps both identities
description: A terminal operation contributes one sample. Every accepted event ID stays bound to that operation for the life of the sample.
tags: core, incidents
---

# Incident redelivery keeps both identities

A producer can deliver a second event for the same completed request. Counting both would inflate error rates. Dropping the second ID would let a different operation claim it later, even after a restart.

Look up each identity independently. When a matching outcome arrives with a new event ID, keep that ID on the original sample. If the event ID already belongs to another operation, reject the batch before committing. A single lookup that stops at the first matching ID makes the decision depend on arrival order.

The extra IDs expire with their sample. Producers that reuse the same event ID on retries add no extra storage.
