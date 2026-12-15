---
'@pikku/core': patch
'@pikku/aws-services': patch
'@pikku/backblaze': patch
'@pikku/addon-admin': patch
---

`ContentService.listFileInfoByPrefix(bucket, prefix, visibility?)` lists files with their size in bytes, when they last changed (ISO 8601) and a content type (the extension's, where the store does not report one). `listFilesByPrefix` is unchanged. Implemented in local, scoped, S3 and B2 content. The admin addon's `contentListFolder` files gain `size`, `lastModified` and `contentType`, its folders gain `size` and `lastModified`, and `contentListBuckets` buckets gain `totalSize` and `lastModified`.
