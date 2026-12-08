---
type: decision
title: A clone is not done while its files hold the original's text
description: pikku changes done refuses a website clone whose apps, packages or db files hold a sentence from the reference's content JSON
tags: cli, changes, clone, content
---

# A clone is not done while its files hold the original's text

`packages/addon/pikku-changes-cli/src/lib/typed-content.ts` compares the project's tracked files under
`apps`, `packages` and `db` with the text blocks in `artifacts/references/<site>/content/pages/`.

Page text is data, imported by a script. A model asked only in prose still typed a whole site into a dev
seed and the message files, where the owner cannot edit it and a published app does not have it.

Only runs of 80 or more letters and digits count, so labels and headings may repeat. Tests and `.mocks/`
may quote the site. A reference without `content/` is not checked.
