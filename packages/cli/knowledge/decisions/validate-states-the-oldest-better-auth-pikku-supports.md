---
type: decision
title: Validate states the oldest better-auth Pikku supports
description: pikku validate errors on a better-auth below the floor in any scanned manifest; the repo holds no root resolution for it
tags: cli, validate, better-auth, dependencies
---

# Validate states the oldest better-auth Pikku supports

Better Auth is first-class in Pikku, so Pikku says which releases it supports.
`pikku validate` reports `better-auth-version-below-min` as an error, and the
published packages ask for the same floor in their ranges. Move both together.

## Rejected

- A root `resolutions` entry holding one exact version: dependency updates do
  not touch it, so it keeps installing an old release under newer ranges.
