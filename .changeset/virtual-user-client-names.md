---
'@pikku/core': patch
'@pikku/cli': patch
---

The client a virtual user is driven through lost its leftover `Scenario` prefix: `ScenarioVirtualUser` is `VirtualUserClient`, `ScenarioVirtualUsers` is `VirtualUserClients`, `ScenarioVirtualUserOf` is `VirtualUserClientOf`, `ScenarioHttpResponse` is `VirtualUserHttpResponse`, `ScenarioInvokeOptions` is `VirtualUserInvokeOptions`, `ScenarioRpcMap` is `VirtualUserRpcMap`, `readScenarioHttpResponse` is `readVirtualUserHttpResponse` and `ScenarioCookieJar` is `VirtualUserCookieJar`. The old names are gone, with no alias. The generated scenario barrel re-exports the new names.
