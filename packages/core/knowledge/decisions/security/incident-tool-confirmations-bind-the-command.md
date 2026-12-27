---
type: decision
title: Incident tool confirmations bind the command
description: A delegated responder may execute one human decision even when a direct responder can choose the command freely.
tags: core, incidents, mcp, permissions
---

# Incident tool confirmations bind the command

A person authorizing escalation reviewed a specific episode, severity and version. If the caller can still choose those fields, a confirmation can be applied to a different decision. If the same caller can reach a direct mutation through public RPC, the client can also skip the confirmation step entirely.

Direct mutations require their own scope. Each delegated tool requires its action scope and an individual tool grant. The application stores an immutable human confirmation outside the tool surface. Core uses a separate command object with a private association to that decision. An ordinary RPC payload cannot supply audit metadata. The host checks both grants and reloads the approval when a write retries. An expired or revoked decision ends execution.

The command receipt stores the human reviewer and decision times beside the causation ID. Workflow events and external sinks receive no approval record. The original issue or incident service enforces the expected version and deduplicates replay. Confirming a request for work conveys no authority to spend money or approve the resulting change.
