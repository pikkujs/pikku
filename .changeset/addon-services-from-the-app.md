---
'@pikku/core': patch
---

Make a call from one addon into another with the application's services. An addon first called by another addon was built from that addon's services, and could miss the database or its own secrets until the server restarted. The credentials and remote tokens the application configured for it are now found too.

If such an addon stored files while the calling addon passed on its content service, they are under `<caller>/<addon>/files`. They are now read from `<addon>/files`, as when the application calls it.
