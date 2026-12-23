---
'@pikku/core': patch
'@pikku/kysely': patch
'@pikku/mongodb': patch
'@pikku/redis': patch
'@pikku/test': patch
---

Add optional versioned checkpoints to ChannelStore. SQL deployments using channelStore should generate and apply the channel-resume schema before enabling WebSocket resumption.
