---
type: decision
title: Share connector code per process
description: Load a pinned package once and authorize each use of a connection.
---

# Share connector code per process

Pin official HTTP add-ons as build inputs. Ship the compiled modules with the reduced metadata so the host can install one private package without resolving the add-on graph at runtime. It loads a package on its first approved call and shares that import across concurrent callers. A user cannot supply a module name for installation. Imports accumulate over the lifetime of the process. Revisit isolation or partitioning if measured memory use across active providers becomes a problem.

The host binds a reviewed operation to a specific consumer, account and resource. It evaluates owner policy on every call. The module cache must never contain a token, a service instance bound to an account or a prior decision. Research runs are read-only and expire. Application stages have separate grants.

The published services own provider-specific behavior such as Airtable query encoding. At build time each connector bundle imports the broker transport as its local fetch. Each invocation gets fresh services with placeholder credentials and one permitted HTTP request. The broker checks the final method and URL, then the host authenticates the request. This preserves existing service methods and avoids changing global fetch.

Only trusted stateless operations that can use the scoped transport belong here. Running a module in the host gives it process privileges. Third-party code needs a separate isolation design. Stateful add-ons remain in their applications.

The catalogue is generated as `dist/connectors.js`: the pinned versions, the release inventory, and for each release its reduced action list and literal `import()` calls for its two modules. A host may bundle the broker into one file, so nothing can be read through `createRequire` or a computed specifier, which a bundler cannot follow. A bundling host therefore carries every pinned connector's code, about 21 MB, though each package still runs only on its first approved call.
