---
'@pikku/cli': patch
---

`usePikkuQuery` and `usePikkuInfiniteQuery` read a remote addon (`wireRemoteAddon`) with `networkMode: 'online'`, so those reads wait while offline instead of retrying and polling. An app whose backend runs on the same computer can now set `networkMode: 'always'` on its `QueryClient` and keep only the remote reads waiting. Options passed to the hook still win, and mutations are unchanged.
