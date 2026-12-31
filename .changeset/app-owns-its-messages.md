---
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
'@pikku/skills': patch
---

An app may build its `messagingHost`, and add to a service of the host's with a spread, such as `messaging: { ...existingServices.messaging, ...registry }`. Both were `PKU726`, so an app that set up messaging as documented could not be published.
