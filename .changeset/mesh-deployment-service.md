---
'@pikku/core': patch
'@pikku/cloudflare': patch
'@pikku/lambda': patch
'@pikku/azure-functions': patch
'@pikku/kysely': patch
'@pikku/redis': patch
'@pikku/mongodb': patch
---

`@pikku/core/mesh` has a new `MeshDeploymentService` base class, which signs a call and reads the reply so a deployment service only implements `send`. All the built-in services use it, so they now fail the same way: the error carries the status and body of a refused call, and a reply that is not JSON throws (Lambda used to return it as a string). `buildMeshHeaders` signs only with the `jwt` and `secrets` it is passed.
