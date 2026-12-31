---
type: decision
title: Relationship graphs store edges by scope
description: A graph provider owns directed edges and traversal within a scope while the application owns object data, authorization and execution order
tags: core, graph, services
---

# Relationship graphs store edges by scope

An application may keep its objects in several stores. Copying their contents into
the graph would give a change two places to land. A graph node carries only the
object type and ID. The application decides when to add or remove a reference.

The definition supplies names and endpoint constraints. Each binding supplies
an authorized scope and the host's provider. A global registry of active bindings
would risk sharing one tenant's service or scope with the next invocation.

A traversal crosses the provider boundary once. A database can follow the path
where the edges live, with no round trip per node. A relationship may contain
cycles, so traversal returns unique references and promises no execution order.
Workflow execution and policy for ordering changes belong to their consumers.
