---
'@pikku/cli': minor
'@pikku/skills': patch
---

`pikku release prepare --local` releases from the branch that is checked out, for apps with no remote or trunk branch. It counts from the last release committed on that branch.

The changelog now leads with what people will notice, in plain words taken from conventional commits: `feat:` under New, `fix:` under Fixed, `perf:` and breaking commits under Changed. A `Release-Note` trailer replaces a commit's words. The JSON result carries the same lines as `notes`.
