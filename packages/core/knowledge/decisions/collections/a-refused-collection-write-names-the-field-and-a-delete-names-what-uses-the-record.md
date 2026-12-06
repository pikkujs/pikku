---
type: decision
title: A refused collection write names the field, and a refused delete names what uses the record
description: The 422 and 409 answers carry a payload a screen can word; the message stays for logs
tags: [collections, errors, images]
---

# A refused collection write names the field, and a refused delete names what uses the record

A person editing a site's content has to be told which field is wrong, not that
"some fields are missing or wrong". So a refusal carries `payload.fields`, each
`{ path, rule, limit? }`, and the rule comes from a fixed list (`required`,
`minLength`, `maxLength`, `type`, `format`, `pattern`, `enum`, `minimum`,
`maximum`, `linkGone`, `taken`, `imageMissing`, `imageType`, `imageSize`,
`imageBroken`, `nothingChanged`). A screen words each rule itself; the
`message` is for logs and is never shown. The schema services now keep every
problem (ajv `allErrors`, cfworker without short circuit) and drop the
wrapper keywords (`properties`, `anyOf`) when a child names the failure, so a form can mark each field at once; a failure no named rule covers (`maxItems`, a `not` with no child) stays, as `invalid`.
A unique refusal is read back into its field from SQLite's message and
Postgres's detail; neither is repeated to the caller.

A delete first counts the rows of every table that references the record and
refuses with `payload.linked` (`collection`, `label`, `field`, `count`), then
asks the database anyway and counts again if it refuses, so a record added
between the two still gets the named answer. A linking collection the caller
may not read is counted without a name, so the count never leaks which
collections exist.

An image's links follow who reads the collection. The generated functions
always need a signed-in caller, so "read without signing in" is declared, as
`publicRead: true` on the collection (its site shows the records to visitors).
Its images then live in the content service's public area with links that do not
expire, which a public site can use; every other collection keeps private
images with 5 minute links, because an internal CMS must not publish its pictures.
An image field's own `public` overrides either way.

Rejected: deriving public images from scopes. A collection function has no
anonymous caller, so there is nothing in its read access to derive it from.

Switching a collection or an image field to public does not move the files it
already stored: they sit in the private area, so earlier pictures are reported
missing until they are uploaded again or moved. A file is removed after an
update or delete only when no row of the table still names its key, because a
caller can set the key of another record's picture on their own record.
