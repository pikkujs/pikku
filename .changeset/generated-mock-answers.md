---
'@pikku/cli': patch
'@pikku/skills': patch
---

`pikku dev` serves `/mock/<function>?scenario=&seed=&delay=`: a fake answer built from the function's output schema with json-schema-faker and faker (loaded on the first request, never in a production process or an app bundle). Scenarios are `healthy`, `empty`, `many`, one per error class the function can answer with, `error`, and any `.mocks/<function>/<name>.json`, which replaces the generated answer of that name. `delay` waits up to 60000 ms before any scenario.

In a Vite dev build the generated `PikkuFetch` adds `window.name` to every call as `x-pikku-frame` when it is non-empty. `pikku dev` keeps a situation per frame (`PUT|GET|DELETE /mock/frames/<frame>`, `{ scenarios, delays }`, forgotten an hour after last use) and answers a `POST /rpc/<function>` that carries the header from the generator, before auth and the real function, when the frame's situation names the function or the function is declared `mock: true`. In `empty`, a count, total or size is 0.

It is on by default and writes no file into the project: `pikku dev` registers the routes and the generated fetch client sends the frame header in a Vite dev build. `scaffold: { mock: false }` in `pikku.config.json` turns both off. `pikku serve` and a production process never register the routes either way.

`GET /mock` on `pikku dev` lists the functions that have an output schema with their scenarios (kind, and status and message for each error class), for a canvas to build its picker from. The dev server also remembers which `/rpc/<name>` functions each frame has called (header present, mocked or real): `GET /mock/frames/<frame>` now returns `{ scenarios, delays, seen }`, `PUT` keeps `seen`, `DELETE` clears it.

The generated `PikkuFetch` sends the frame header only for a window name the server accepts. The frame middleware and catalog only touch exposed functions (never `constructor` and the like), `PUT /mock/frames/<frame>` validates functions and scenarios (400), `GET` of an unknown frame answers 200 with empty fields, frames are evicted by last use, and parsed meta is cached by mtime. Generated arrays keep the schema's `minItems` and `maxItems`, `many` applies to the outermost array only, and the request echo fills top-level fields only.

Addon functions are mocked like the project's own, under their rpc name (`studio:account`): listed in `GET /mock`, accepted by `PUT /mock/frames/<frame>` with their scenarios, answered on `/mock/<ns:fn>` and on a framed `/rpc/<ns:fn>` (`mock: true` ones with no situation entry), and recorded in `seen`. The addon and the `wireAddon` `expose` must both expose the function, and a `remote` addon still runs for real.

A framed call through the function's own HTTP route (`GET /orders/42`, which is how the generated react-query hooks call it) is answered the same way as `/rpc/<name>`: the route is resolved with the real router to its function, the situation, `mock: true`, delay, `seen` and exposure rule apply, and the route params, query and body are the input. Streams, `returnsJSON: false`, XML routes, upgrades and event-stream requests are never mocked. A route that references an addon function (`ref('studio:account')`) is answered under `ns:fn`.

Generated answers are built from the real one when `pikku dev` has seen it: a 2xx JSON body of an exposed function (framed or not, `/rpc` or its HTTP route, never a mocked answer) is kept in memory only (at most 200 KB each, 300 functions). `healthy` is that answer, `many` grows its lists to 50 items with distinct ids and names and the same enums and booleans, `empty` empties every list; a function not seen yet, or a real list that was empty, is generated from the schema as before. `GET /mock` adds `source: 'sample' | 'generated'` per function.

A hand-written mock is now one file: `.mocks/<function>/<scenario>.json` is `{ state, default, status, delayMs, label, description, data }` with the answer in `data`, replacing the `<scenario>.json` and `<scenario>.meta.json` pair. `pikku mocks add`, `diff`, `sync`, the generated React Query mock client and the stub hooks read and write the single file; an old pair is no longer read.

Mocks are for developer machines: `pikku dev` leaves them off when `PIKKU_ENV` names anything but a local environment, such as `staging`.
