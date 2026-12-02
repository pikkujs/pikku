---
'@pikku/addon-admin': patch
'@pikku/better-auth': patch
'@pikku/cli': patch
---

`@pikku/addon-admin` manages a project's own stored files: `contentListBuckets` (the buckets `pikku.config.json` declares, which backends use each, how many files each holds on its private and public side, whether the store could reach it, and the upload size limit), `contentListFolder` (one level of a declared bucket: its folders with file counts and its files with the side each is on), `contentDownloadUrl` (a signed one-hour link on the private side, the plain link on the public side), `contentDeleteFile` and `contentDeleteFolder` (refuses the top of a bucket). Reads need the new `admin:content:read` scope and deletes `admin:content:manage`; both are added to `ADMIN_SCOPE_TREE` in `@pikku/better-auth`. Every call refuses a bucket the project does not declare. The addon needs the whole store, so the `wireAddon` `pikku all` generates for it now sets `globalContent`; a hand-wired admin addon must set it too.
