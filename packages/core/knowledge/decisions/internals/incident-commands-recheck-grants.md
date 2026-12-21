---
type: decision
title: Incident commands recheck grants on every write attempt
description: A responder can lose access while a command waits for a snapshot or retries a contested write.
tags: core, incidents, permissions
---

# Incident commands recheck grants on every write attempt

The host can rebuild a manager on each catalog read. Requiring object identity would reject valid retries. Checking only the project, stage and subject would let a different tenant supply the grant for a command against the original group.

Bind the command to the authenticated principal. After each snapshot read, resolve the action again and compare the entire group identity before applying the command. Direct and confirmed commands share the same check point. Only confirmed commands attach human approval details to the receipt. The check lives outside durable state so a replay needs current authority.

A reader can also lose access while storage loads a page or an individual record. Resolve the same grant and compare the group again before returning the result. This costs a second catalog lookup on each read. A cached grant would defeat the check.

The host cannot lock an external membership service across a store write. Installations that require atomic revocation must also check membership in the transaction that commits the state.
