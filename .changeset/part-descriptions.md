---
'@pikku/core': patch
'@pikku/inspector': patch
---

`defineSystem` accepts an optional `title` and `description`, written for people. They are kept in the primitive metadata and on each system of the app's world, so tools can show what a system does without reading its code. `definePrimitive` can take them from its own fields with `map`. An older Pikku cannot read the metadata of an addon whose systems have them.
