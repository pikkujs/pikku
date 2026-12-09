---
type: decision
title: validate holds binary files to Git LFS without breaking existing projects
description: Findings warn on a plain run so an upgrade breaks no CI; an unfetched pointer is an error only in release mode
tags: [validate, git, lfs]
---

# validate holds binary files to Git LFS without breaking existing projects

- Types are chosen by extension, in `src/utils/lfs-file-types.ts`, exported from
  `@pikku/cli/addon-support/validate` so whatever sets projects up writes the
  same rules. Size thresholds were not used: which files go to LFS must be
  readable from `.gitattributes`.
- An unfetched pointer is the one finding that becomes an error under
  `--strict`: a build from that checkout ships a text stub. On a plain run it
  warns, because CI checkouts skip LFS by default and a patch release must not
  fail them. The owner can change this in one line, and a project can through
  `validate.rules`.
- Everything else is `warn` or `info`, in release mode too. Projects with images
  already in history would otherwise fail on upgrade, and moving history is not
  something validate asks for.
- `stl`, `gcode`, `step` and `stp` can be text and are listed anyway: they are
  machine written and large.
- Only files in the index are judged, so generated files git does not hold stay
  quiet.
- Index objects are read through one `git cat-file` batch, never one process per
  file, and with lazy fetching off, so a partial clone downloads nothing. A git
  that cannot answer yields `git-lfs-skipped` instead of failing validate.
- Missing rules for types a project holds no file of are `info`, so an app with
  no binaries is not warned.
- Attributes are resolved by `git check-attr`, never by parsing
  `.gitattributes`, so nested files and `-filter` opt-outs count as git counts
  them.
- The check runs only at the root of a project inside a work tree, and changes
  nothing.
