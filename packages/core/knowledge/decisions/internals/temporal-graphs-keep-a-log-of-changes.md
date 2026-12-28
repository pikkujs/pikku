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
`validAt` from the caller and `recordedAt` from the provider, and no write
updates or removes it. The state at (V, K) is the record with the greatest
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
pushed ahead of the clock is still readable at once. The in-memory provider
refuses a write if its next record time would exceed JavaScript's safe integer
range. It checks before updating either the history or the current edge, so a
failed write leaves the two views consistent.

## Now is not only the clock

"Now" first meant `validAt <= clock`. A clock that stepped back, or a second
process on one SQLite file a few milliseconds behind, then lost writes: a
connect at 100 followed by a disconnect at 95 found the edge not yet connected,
stored nothing, and left it connected for good from 100.

So each record stores `due`: 1 when the write had no `at`, or an `at` that had
already come by the provider's clock, and 0 for a change still to come. Default
reads and writes count a record if `validAt <= clock` or `due = 1`: a change
that was current when written stays in effect whatever a later clock says. A
default write is stored at the clock's time or the `validAt` of the record it
changes, whichever is later, so it is never outranked by what it replaces.

`due` was first inferred from `validAt <= recordedAt`. Record times only rise,
so one write from a clock a year ahead made every later change scheduled within
that year take effect at once, granting access early.

A change dated in the future stays pending until the clock reaches it, and a
default disconnect before then does not cancel it. Reads with an explicit
`validAt` ignore `due`.

`due` covers only what had come at the write. A scheduled change takes effect by
the clock alone, so a clock behind its instant does not see it yet. A default
write from a clock that is ahead is dated by that clock and stays on top of
changes dated before it, until another default write replaces it.

## The in-memory provider

It is for development and tests only. It is kept correct against the shared
suite and nothing more: no tuning, no limits.

## History authorizes nothing

Having been a member gives no access now. A caller is authorized with
present-day permission first, and reads history second. A view returned by
`at` cannot write.

## Taking a node out of history

`disconnect` ends an edge and keeps every record of it, so identifiers that are
personal data need another way out. The bound graph has two: `anonymise` renames
the node to a random ID, and `erase` deletes its records. Anonymise is the one
for people, because erasing someone changes what the graph says was true about
everyone around them. Anonymising is as far as an identifier can be removed
without tainting the graph. Erase is for what should never have been in it.

They sit on the bound graph, not on a relation, and match by graph, scope, node
type and ID while ignoring the relation name. A relation renamed or removed from
the definition still has records naming the person.

The new ID is never returned or logged, so the call cannot be used to keep a
mapping back to the person.

Each is one statement, so it applies whole and stays inside a caller's
transaction. There is no lock against concurrent writers: the caller stops
writes for the node first, and calling again cleans up a late record.

There is no expiry, date range, undo or removal of a single link.
