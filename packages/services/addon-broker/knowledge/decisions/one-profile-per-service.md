---
type: decision
title: One profile per service
description: A key is only added to a request that matches the reviewed profile of its service.
---

# One profile per service

A binding fixes one exact address for one action, so a host has to write one for every use. A general broker cannot know the address in advance, because the caller supplies the input. The profile states what every request of a service must look like instead.

A profile says where the key goes, because connectors do not reliably know. In a run of all 186 with a dummy key, 154 sent it as a bearer token, including Freshdesk, which only accepts it as a user name.

It also names the one method and path each action may use. Many connectors put ids into the path unchanged, so the id `../orders/1` would turn deleting a customer into deleting an order. Checking only the host would miss that. The path also decides whether an action only reads: some searches are sent as POST.

The key is read after the request has matched. An action without a path cannot be called, so a connector update cannot add one unnoticed. Labels for reading belong in the connector packages. Until they are there, the profile carries them.
