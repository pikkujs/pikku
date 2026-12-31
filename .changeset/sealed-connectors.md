---
'@pikku/core': patch
'@pikku/cli': patch
'@pikku/skills': patch
'@pikku/inspector': patch
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
---

An addon says where it has to run: `"addon": { "extension": "embedded" }` inside an app, sharing its database, or `"sealed"` on its own, never inside an app. Left out, whoever installs it decides. `"extension": true` is now `"embedded"`.

`pikku all` also writes `sealed/` for every addon that is not embedded: all of its code in one file, and what it does and which servers it needs. A host can then run it without a network and without giving it the key. When that is not possible, `pikku-addon-sealed.gen.json` says why. That file is an ordinary request handler, `POST /rpc/<function>`, so the addon behaves as in an app. `content` keeps files at its host, and `rpc.agent.run` works for agents that name a `defineModel`: the host picks the model and pays.
