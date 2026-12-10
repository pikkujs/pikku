---
'@pikku/express-middleware': patch
---

`pikkuExpressMiddleware` no longer calls `next()` after it has answered a request, which made a route registered after it fail with `ERR_HTTP_HEADERS_SENT`. A request Pikku does not handle (no matching route, with `respondWith404: false`) now goes to the next handler without the response being touched, instead of getting an empty 200. Pikku can be mounted before other routes.
