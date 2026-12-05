---
type: decision
title: A harness declares its agent
description: The declaration says who the agent is and what it may change, and one declaration serves chat and builds
tags: [harness, pi, agent]
---

# A harness declares its agent

A host shows a harness's agent to a person and runs it to build. Both come from
the declaration, so a host needs no knowledge of one harness.

- Everything is a literal in the meta: a host can show what a harness will load
  before it runs any of it. UI stays out of the declaration.
- Talking and building are separate Pi sessions. A build forks the conversation,
  because it resumes with gate findings, can run beside others and replays by
  step. A talking agent only reads unless the declaration says otherwise: it is
  run without project trust, extensions or MCP servers, because a tool allowlist
  alone keeps MCP tools and a project's own configuration could add servers.
- Steering needs Pi's RPC mode, so `piAgent` uses it only when given a steering
  channel. RPC mode splits records on LF alone and refuses `@file` arguments, so
  images go as data.
- The harness's `writes` is judged by diffing the base against `HEAD`, without
  rename detection, so a change outside it stays refused until it is put back. It
  cannot be waived. The base is the commit the run's `base` named when it began,
  and it must still be an ancestor of `HEAD`. A three-dot diff from the merge base
  was rejected: an agent that rewrites history below the base, or moves the base
  branch, empties it. A build that rebases onto a newer base mid-run is refused
  for the same reason.
- Pi's session files and RPC protocol are its own: forking and steering were
  checked against Pi 1.7.0.
