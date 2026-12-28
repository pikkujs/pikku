---
'@pikku/core': patch
---

Honor stopped HTTP upgrade middleware on local and serverless channels. Carry validated opening data and identity across serverless events, report failed handshakes and remove partial registrations. Release wire services and pending RPCs on failure. Messages on a serverless channel run without a session unless the session that connected is the one in the session store. Enforce subscription expiry while preserving renewals during rechecks.
