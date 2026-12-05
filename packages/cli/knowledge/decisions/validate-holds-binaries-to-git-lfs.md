---
type: decision
title: validate holds binary files to Git LFS without breaking existing projects
description: Only an unfetched pointer is an error; binaries already committed are warnings because history is never rewritten
tags: [validate, git, lfs]
---

# validate holds binary files to Git LFS without breaking existing projects

- Types are chosen by extension, in `src/utils/lfs-file-types.ts`, exported from
  `@pikku/cli/addon-support/validate` so whatever sets projects up writes the
  same rules. Size thresholds were not used: which files go to LFS must be
  readable from `.gitattributes`.
- An unfetched pointer is the one error: a build from that checkout ships a text
  stub in place of the file.
- Everything else is `warn` or `info`, in release mode too. Projects with images
  already in history would otherwise fail on upgrade, and moving history is not
  something validate asks for.
- Missing rules for types a project holds no file of are `info`, so an app with
  no binaries is not warned.
- Attributes are resolved by `git check-attr`, never by parsing
  `.gitattributes`, so nested files and `-filter` opt-outs count as git counts
  them.
- The check runs only at the root of a project inside a work tree, and changes
  nothing.
