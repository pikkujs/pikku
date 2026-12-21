---
type: decision
title: Each provider attempt gets a separate receipt
description: SDK summaries lose evidence and an agent can spend across several steps.
tags: [agent, accounting]
---

# Each provider attempt gets a separate receipt

One agent turn can spend twice even if a tool runs once. Counting both the
provider calls and the turn total would duplicate that spend. The metered
runner binds an authorization to one resolved model and disables automatic
retries. Cancellation can race with the provider accepting a request, so the
host records dispatch intent before the call and receives evidence even when
the consumer disconnects.

On the V4 Chat adapters the normalized SDK totals discard `usage.cost` and
can substitute zeros for absent counters. Project allowlisted fields before
normalization. A missing amount may still be calculable. A missing token
count cannot safely be assumed to be zero. The accounting service decides
whether the source is authoritative for the selected route.

The runner waits for a complete tool call and a valid finish before handing
the call to the existing SDK executor. A late error invalidates generated
output while retaining confirmed usage. A partial response may already have
reached the user when settlement fails. Retrying that attempt would risk
paying the provider a second time.
