---
type: decision
title: Incident investigations follow committed event order
description: Issue identity survives a reopen, so eligibility also depends on the events after the investigation request.
tags: core, incidents
---

# Incident investigations follow committed event order

Checking for an open issue and no active incident would resurrect old work after a responder closed an incident and kept its issue open. The same issue ID can also survive resolution and recurrence.

Find the latest relevant event in committed order. A declaration supersedes investigations across the group. A change to one issue supersedes only its own request. Several transitions can share the same timestamp, so a timestamp comparison cannot settle the order. The original delivery and receipt stay available for audit.

An expired threshold can return to monitoring without changing issue identity. Check the latest triage decision when dispatching an automatic request. A manual request supplies separate human authority and survives a change in the rolling window.
