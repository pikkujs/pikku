---
'@pikku/cli': patch
'@pikku/skills': patch
---

`pikku dev` mocks the functions of a remote addon (`wireRemoteAddon`) the way it mocks local and in-process addon ones: listed in `GET /mock` with scenarios from the output schema in the addon's SDK contract, accepted by `PUT /mock/frames/<frame>`, answered in a frame on `POST /rpc/ns:fn` without being forwarded, and recorded in `seen`. Unframed calls still go to the addon's host, and `pikku serve` and production never mock.
