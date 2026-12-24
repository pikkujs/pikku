---
'@pikku/cli': patch
'@pikku/deploy-standalone': patch
'@pikku/skills': patch
---

Default `pikku binary` and standalone application builds to Bun AOT. Build with Bun 1.5+ on the target platform or set `PIKKU_COMPILE_AOT=0` to use JIT for cross-compilation. Standalone builds preserve public error names when minifying.
