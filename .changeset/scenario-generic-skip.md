---
'@pikku/cli': patch
---

`pikkuScenario<In, Out>({ skip, before, after })` no longer fails with TS2353. The generic overload of the generated scenario types now accepts the same `skip`, `before` and `after` as the schema overload.
