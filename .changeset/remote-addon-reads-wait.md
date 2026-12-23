---
'@pikku/cli': patch
---

New setting in `pikku.config.json`: `experimental: { remoteAddonAlwaysRemote: true }` says every `wireRemoteAddon` addon is reached over the internet. `usePikkuQuery` and `usePikkuInfiniteQuery` then read them with `networkMode: 'online'`, so those reads wait while offline even when the app's `QueryClient` says `'always'`. Off by default. Options passed to the hook still win, and mutations are unchanged.
