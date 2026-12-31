---
'@pikku/core': patch
'@pikku/bun-server': patch
'@pikku/node-http-server': patch
'@pikku/cli': patch
---

A request path with a broken escape, such as `/users/%`, is answered with 400 instead of 500. The same list in the query and the body is no longer a conflict. A dev server that cannot start no longer ends the process that started it.
