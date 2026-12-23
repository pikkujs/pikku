---
'@pikku/cli': patch
'@pikku/skills': patch
---

`pikku release prepare --local` releases from the branch that is checked out, for apps with no remote or trunk branch. It counts from the last release committed on that branch.

The changelog now leads with what people will notice, in plain words taken from conventional commits: `feat:` under New, `fix:` under Fixed, `perf:` and breaking commits under Changed. A `Release-Note` trailer replaces a commit's words. The JSON result carries the same lines as `notes`.

A new function version next to the old one is a minor release that lists the old version under Deprecated. Removing a version from the source is now always a major release. Before, it was a minor while `versions.pikku.json` still listed the version, although nothing served it. A wiring that moves to a function its callers do not fit is a major release too.
