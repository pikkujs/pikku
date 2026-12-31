---
'@pikku/cli': patch
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
'@pikku/skills': patch
---

An app may build its `messagingHost`, and add its messages to the host's: `messaging: { ...existingServices.messaging!, ...registry }`. Both were `PKU726`, so an app that set up messaging as documented could not be published. Starting such an app no longer warns that it discards what the host passed in.
