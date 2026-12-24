---
type: overview
title: Document synchronization
description: Persistence and trust boundaries for Loro documents
---

# Document synchronization

The application authorizes access and assigns authors. Loro peer IDs describe
replicas and carry no authority. Services that enforce rules per field should
validate typed operations on the server and commit the resulting document.
Raw updates are appropriate only for writers trusted to change the whole document.

The Kysely adapter serializes appends by collection, document ID and version.
A concurrent writer must reload and repeat validation. The complete update log
supports historical reads and recovery if a snapshot cannot be downloaded.
Keep old updates while any history or recovery path depends on them.
