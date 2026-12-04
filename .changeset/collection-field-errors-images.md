---
'@pikku/core': patch
'@pikku/cli': patch
'@pikku/skills': patch
'@pikku/schema-ajv': patch
'@pikku/schema-cfworker': patch
---

Collections: a refused write says which value, a delete says what still uses the record, and images can be public. The schema services (ajv and cfworker) report every problem, not the first, and an `UnprocessableContentError` now carries `payload.fields` with each value's path, the rule it broke and the limit it crossed. Generated collection writes answer the same way for a link to a record that is gone (`linkGone`), an image that is missing, the wrong type, too big or broken, a patch that changes nothing, and a unique value that is taken (a `ConflictError` naming the field). A required text column refuses the empty and the blank. A delete of a record other tables point at answers `ConflictError` with `payload.linked` (collection, label, field, count; the first two are null where the caller may not read that collection); `describeCollections` adds `linkedFrom` and a `functions.links` read that counts them. A collection with `publicRead: true` gives its image fields public links that do not expire (an image field may say `public` itself); lists carry `previewUrls`; a replaced or deleted image file is removed after the write; and `pikku dev` and `pikku serve` raise the upload size limit to the largest image `maxBytes`. A relation, money or image field with no label of its own drops the ending that says how it is stored (`pageId` is Page, `amountMinor` is Amount, `imageUrl` is Image), so an existing app's generated labels change when it regenerates.
