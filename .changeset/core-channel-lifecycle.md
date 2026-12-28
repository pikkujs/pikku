---
'@pikku/core': patch
---

Honor stopped HTTP upgrade middleware on local and serverless channels. Carry validated opening data and identity across serverless events, report failed handshakes and remove partial registrations. Release wire services and pending RPCs on failure. Enforce subscription expiry while preserving renewals during rechecks.
