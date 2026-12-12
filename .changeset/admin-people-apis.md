---
'@pikku/addon-admin': minor
'@pikku/better-auth': minor
'@pikku/core': patch
---

Admin addon: the People screens' backend. `listUsers` now says what kind of account each user is (person, bot or guest), when they last signed in and their two-step state, and takes `filter` and `includeCounts`. New: `getUser`, `revokeUserSession`, `unlockUserTwoFactor`, `resetUserTwoFactor`, `createUserApiKey`, `revokeUserApiKey`, `createMachineUser`, `setMachineUserOwner`, `getSignInSetup` and `setSignInPolicy`, with new `admin:users:twoFactor`, `admin:users:keys`, `admin:users:machine`, `admin:signin:*`, `admin:orgs:*` and `admin:apps:*` scopes.

`@pikku/better-auth` gains the `pikkuMachineUser()` and `pikkuTwoFactorPolicy()` plugins, the `PIKKU_SIGN_IN_POLICY` helpers (`parseSignInPolicy`, `validateSignInPolicy`, `mustUseTwoFactor`) and the helpers behind the new functions.

`@pikku/better-auth` also gains `AUTH_PLUGIN_RECIPES` (copy, imports, call and settings for 26 official plugins), `CORE_AUTH_SECTIONS`, and a token-scanning source editor (`setAuthPlugin`, `authPluginsIn`, `setAuthPluginOption`, `readAuthOptions`, `setAuthOptions`), also at the dependency-free `@pikku/better-auth/source-edit`. `getSignInSetup` returns the recipes and settings metadata.

`@pikku/core`: an addon's `variableGrants` and `globalVariables` now also hold on the RPC call path (`rpc.invoke` and the exposed RPC routes), where they were dropped.
