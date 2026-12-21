---
type: decision
title: Incident recovery needs independent producer membership
description: A quiet or sampled trace store cannot prove every HTTP outcome arrived.
---

# Incident recovery needs independent producer membership

A positive fault count can justify responding even if delivery is lossy. Proving healthy traffic requires a denominator. A replica that loses every export is invisible in storage, so the host must supply a trusted, exhaustive roster for the interval. Each boot has a unique stream and assigns sequence numbers before delivery can fail. The host must disable verification if it cannot guarantee membership or monotonic completion times.

Two completions can share a millisecond. After a gap, coverage starts one millisecond after the first observed completion in the continuous suffix. The closing boundary is exclusive. A later delivery at exactly that time must still be able to open the next episode.

The same proof supports rates and latency. A failure-only store can make one fault in a thousand requests appear to be a complete outage. The manager checks observed failures against the proof, uses the verified successes for denominators and requires each sustained window to fit inside the proof. A later fault vetoes recovery without erasing a proven earlier breach. A latency incident can start with zero failed requests, so hosts also evaluate covered groups that have no open issue.
