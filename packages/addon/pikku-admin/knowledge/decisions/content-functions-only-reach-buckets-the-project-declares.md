---
type: decision
title: The content functions reach only the buckets pikku.config.json declares, read through metaService
description: contentListFolder, contentDownloadUrl and the deletes refuse a bucket the project's content block does not list, and refuse every bucket when the config cannot be read; reads need admin:content:read and deletes admin:content:manage
tags: admin, content, scopes, metaService, buckets
---

# The content functions reach only the buckets the project declares

The admin addon is handed the whole `ContentService` (`globalContent`), so nothing in the
store itself stops a call naming any folder. `requireDeclaredBucket` in
`src/lib/content-store.ts` is that limit: the bucket must be in the root
`content.buckets` of `pikku.config.json`.

The config is read with `metaService.readProjectFile`. That resolves against the
directory above the metadata root, which is the project root for the shared `.pikku`
tree and `.pikku/backends` for one backend's tree, so both `pikku.config.json` and
`../../pikku.config.json` are tried. A host that ships no config (a deployed stage
whose `metaService` is remote) gets `configKnown: false` from `contentListBuckets` and
a refusal from every bucket call: "cannot be read" is not reported as "no buckets".

`content.sizeLimit` is the largest file one upload may hold, not a quota, and is
reported as such.

`ContentService.listFilesByPrefix` returns keys only, so no size or date is reported for
a file. Adding them means a new method on the interface implemented by `LocalContent`,
`ScopedContentService`, the S3 and the B2 stores; that was left for a change of its own.

Reads (`contentListBuckets`, `contentListFolder`, `contentDownloadUrl`) need
`admin:content:read`; `contentDeleteFile` and `contentDeleteFolder` need
`admin:content:manage`. `contentDeleteFolder` refuses an empty prefix, because the top of
a bucket is not a folder.

**What this rules out:** listing or deleting a folder the project never declared as a
bucket, including another addon's own folder, through these functions.
