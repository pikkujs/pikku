---
'@pikku/cli': patch
'@pikku/addon-admin': patch
---

The generated admin addon wiring now sets `globalVariables`. `admin:variable*` and the sign-in policy (`getSignInSetup`, `setSignInPolicy`) read and write variables by name at runtime, which a scoped variables service refuses, so they failed under the standard wiring.
