---
'@pikku/addon-admin': patch
'@pikku/better-auth': patch
'@pikku/core': patch
'@pikku/code-edit': patch
---

Admin addon: the People screens' backend. `listUsers` now says what kind of account each user is (person, bot or guest), when they last signed in and their two-step state, and takes `filter` and `includeCounts`. New: `getUser`, `revokeUserSession`, `unlockUserTwoFactor`, `resetUserTwoFactor`, `createUserApiKey`, `revokeUserApiKey`, `createMachineUser`, `setMachineUserOwner`, `getSignInSetup` and `setSignInPolicy`, with new `admin:users:twoFactor`, `admin:users:keys`, `admin:users:machine`, `admin:signin:*`, `admin:orgs:*` and `admin:apps:*` scopes.

`@pikku/better-auth` gains the `pikkuMachineUser()` and `pikkuTwoFactorPolicy()` plugins, the `PIKKU_SIGN_IN_POLICY` helpers (`parseSignInPolicy`, `validateSignInPolicy`, `mustUseTwoFactor`) and the helpers behind the new functions.

The org, team and OAuth app functions: `listOrganizations`, `getOrganization`, `createOrganization`, `deleteOrganization`, `addOrganizationMember`, `setOrganizationMemberRole`, `removeOrganizationMember`, `inviteToOrganization`, `cancelInvitation`, `resendInvitation`, `setOrganizationMemberLimit`, `createTeam`, `getTeam`, `deleteTeam`, `addTeamMember`, `removeTeamMember`, `listOAuthClients`, `rotateOAuthClientSecret`, `revokeOAuthClientTokens`, `setOAuthClientDisabled` and `setOAuthClientOwner`.

`@pikku/code-edit` gains the dependency-free `@pikku/code-edit/auth-source-edit` entry: `AUTH_PLUGIN_RECIPES`, `AUTH_PLUGIN_OPTIONS`, `CORE_AUTH_SECTIONS` and a token-scanning editor for the `pikkuBetterAuth(...)` file (`setAuthPlugin`, `authPluginsIn`, `setAuthPluginOption`, `readAuthOptions`, `setAuthOptions`) that turns a plugin or a setting on and off as a text edit.

`@pikku/core`: an addon's `variableGrants` and `globalVariables` now also hold on the RPC call path (`rpc.invoke` and the exposed RPC routes), where they were dropped.
