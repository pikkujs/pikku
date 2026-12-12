---
type: decision
title: A graph workflow's nodes and config are closed too; anything the extractor cannot read is PKU646
description: pikkuWorkflowGraph is read against a fixed set of keys, options and value shapes; whatever the extractor cannot represent fails the build with PKU646 instead of being skipped
tags: [inspector, inspector-go, inspector-rs, workflow, graph]
---

# A graph workflow's nodes and config are closed too; anything the extractor cannot read is PKU646

Decided 2026-12-12, as the graph counterpart of
[a DSL workflow body is a closed whitelist](a-dsl-workflow-is-a-closed-whitelist.md)
(PKU641). Owner rule: if the compiler cannot convert something in a workflow,
the build fails. It never silently drops it.

```decision
chosen: Both inspectors collect every problem in a pikkuWorkflowGraph and refuse
  the graph with PKU646 INVALID_GRAPH_WORKFLOW, one line per problem naming the
  node, the key and the fix. A refused graph is not registered.
rules-out:
  - A bare `continue` for an entry, key, option or value the extractor cannot
    read (spreads, shorthand, computed keys, non-literal values)
  - Reading the removed `onError` as nothing: it names `recover` instead
  - Compiling a `next` or `recover` target that is not a node, or a template
    placeholder with no argument, as a dangling edge or `{"$ref":"unknown"}`
because: The graph is what runs. A node that lost its `retries` or its edge
  compiled fine and ran differently from the source, with nothing in the build
  to say so.
```

## The closed set

- **Top level:** `name` (a string literal), `description`, `tags`, `notes`,
  `expose`, `auth`, `disabled`, `nodes`, `config` (the keys of
  `PikkuWorkflowGraphConfig`). Anything else is unknown.
- **Node options:** `next`, `recover`, `compensate` (only `false`), `input`,
  `forEach`, `mode`, `retries`, `retryDelay`, `notes`.
- **Targets:** `next` and `recover` name nodes of the same graph; `recover`
  may also be `'ignore'`.
