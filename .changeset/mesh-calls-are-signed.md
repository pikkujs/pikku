---
'@pikku/core': patch
---

A call between units of a Cloudflare, Lambda or Azure deploy is now signed. The generated entry builds its deployment service before the app has built `jwt` and `secrets`, so the call went out with no token and the receiving unit refused it with a 401. The deployment service now takes whichever it was not given from the app's singleton services. The app still provides `jwt` and `PIKKU_MESH_SECRET`.
