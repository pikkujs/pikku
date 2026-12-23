---
type: decision
title: Incident recovery needs independent producer membership
description: A quiet or sampled trace store cannot prove every HTTP outcome arrived.
---

# Incident recovery needs independent producer membership

A positive fault count can justify responding even if delivery is lossy. Proving healthy traffic requires a denominator. A replica that loses every export is invisible in storage, so the host must supply a trusted, exhaustive roster for the interval. Each boot has a unique stream and assigns sequence numbers before delivery can fail. The host must disable verification if it cannot guarantee membership or monotonic completion times.

Two completions can share a millisecond. After a gap, coverage starts one millisecond after the first observed completion in the continuous suffix. The closing boundary is exclusive. A later delivery at exactly that time must still be able to open the next episode.

The same proof supports rates and latency. A failure-only store can make one fault in a thousand requests appear to be a complete outage. The manager checks observed failures against the proof, uses the verified successes for denominators and requires each sustained window to fit inside the proof. A later fault vetoes recovery without erasing a proven earlier breach. A latency incident can start with zero failed requests, so hosts also evaluate covered groups that have no open issue.

Recovery also depends on the condition stored at declaration. JavaScript accepts every member of an empty window list, which once allowed a zero-window default to close an incident on silence. Copy and validate the host default when building the manager. Check persisted conditions again on restart so a malformed legacy record stays open for review. Avoid substituting the latest default for the original contract.

HTTP roots become visible when the request finishes. A 90-second request can already be outside a minute of starts when its 503 arrives. A host can opt into a longer start range and partition the minute by completion time. Stores must apply both bounds before the row limit so short, older completions cannot crowd out slow failures. This bounded scan still supplies only positive evidence.
