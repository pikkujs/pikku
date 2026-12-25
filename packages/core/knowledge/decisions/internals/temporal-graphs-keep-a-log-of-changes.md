---
type: decision
title: Temporal graphs keep a log of changes
description: A temporal graph appends change points with a valid time and a provider-owned record time, through a separate provider capability, and history grants nothing
tags: [core, graph, services]
---

# Temporal graphs keep a log of changes

A team records on 5 March that a member joined on 1 January. Both answers to
"was she a member on 1 February" are needed: yes, with what is known today, and
no, with what was known on 1 February. A record therefore carries two times,
`validAt` from the caller and `recordedAt` from the provider, and is never
updated or removed. The state at (V, K) is the record with the greatest
`validAt <= V` among those with `recordedAt <= K`, ties going to the greatest
`recordedAt`.

This gives half-open intervals, lets records arrive in any order, and makes a
correction an ordinary write of the opposite change at the same instant. A
backdated connect leaves a later disconnect in place, because it says nothing
about the instants after that one.

## A capability, not more arguments

History is `GraphService.temporal`, a separate `TemporalGraphStore`. Optional
time arguments on `connect` or `has` would be ignored by a provider written
before them, which would then return current data as history, or overwrite it.
With a capability, binding a temporal graph to such a provider throws.

It also keeps history apart from the edges of a plain graph. Turning `temporal`
on starts empty. There is no import: nothing knows when an existing edge began,
and an invented start date would be indistinguishable from a recorded one.

## The provider owns the clock

`recordedAt` is what makes an audit answer trustworthy, so no caller supplies
it, and it rises strictly for each edge even within one millisecond or when the
clock steps back. A read without `knownAt` applies no filter on it, so a write
pushed ahead of the clock is still readable at once.

The default `validAt` is the clock's own reading and is not forced to rise. If
a clock steps back, a change made without `at` can stay out of effect until the
clock catches up, and a change made before the step can outrank one made after
it. Raising the default would hide a write from the read that follows it.

## History authorizes nothing

Having been a member gives no access now. A caller is authorized with
present-day permission first, and reads history second. A view returned by
`at` cannot write.

## Not solved: erasure

`disconnect` ends an edge and keeps every record of it. There is no way to
erase one, so identifiers that are personal data need a retention and erasure
design before they are stored here.
