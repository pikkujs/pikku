export { createAuthHandler } from './auth-handler.js'
export {
  CROSS_SITE_COOKIE_HEADER,
  CROSS_SITE_SET_COOKIE_HEADER,
  decodeSetCookies,
} from './cross-site-cookies.js'
export { createResolvedAuthGetter, getAuthSession } from './auth-api.js'
export { betterAuthSession } from './auth-session.js'
export type {
  BetterAuthSessionOptions,
  BetterAuthSessionResult,
} from './auth-session.js'
export type {
  ImpersonationOptions,
  SessionLike,
  MapSession,
} from './auth-session-impersonation.js'
export { withResolvedScopes } from './auth-session-scopes.js'
export {
  ADMIN_SCOPES,
  ADMIN_SCOPE_ROOT,
  ADMIN_SCOPE_TREE,
  OPERATOR_SCOPE_ROOTS,
  resolvedUserHoldsScopes,
} from './auth-scopes.js'
export {
  countAuthTwoFactorBackupCodes,
  createAuthMachineUser,
  createAuthUser,
  createAuthUserApiKey,
  deleteAuthUser,
  resetAuthUserTwoFactor,
  revokeAuthUserApiKey,
  revokeAuthUserSession,
  revokeAuthUserSessions,
  sendAuthUserSignInLink,
  setAuthMachineUserOwner,
  setAuthUserBanned,
  setAuthUserPassword,
  unlockAuthUserTwoFactor,
} from './admin-users.js'
export type { AuthGetter } from './admin-users.js'
export { pikkuBan, BAN_PLUGIN_ID } from './ban-plugin.js'
export {
  pikkuMachineUser,
  MACHINE_USER_PLUGIN_ID,
} from './machine-user-plugin.js'
export {
  pikkuTwoFactorPolicy,
  TWO_FACTOR_POLICY_PLUGIN_ID,
} from './two-factor-policy-plugin.js'
export type { TwoFactorPolicyOptions } from './two-factor-policy-plugin.js'
export {
  DEFAULT_SIGN_IN_POLICY,
  SIGN_IN_POLICY_VARIABLE,
  mustUseTwoFactor,
  parseSignInPolicy,
  validateSignInPolicy,
} from './sign-in-policy.js'
export type { SignInPolicy, TwoFactorRequirement } from './sign-in-policy.js'
export type { BanPluginOptions } from './ban-plugin.js'
export {
  pikkuVirtualUser,
  virtualUserCredentialEnvKey,
  parseVirtualUserCredential,
} from './virtual-user-plugin.js'
export type {
  VirtualUserPluginOptions,
  VirtualUserCredentialsOptions,
} from './virtual-user-plugin.js'
export {
  VIRTUAL_USER_NOT_PROVISIONED_MESSAGE,
  VIRTUAL_USER_SIGN_IN_DISABLED_MESSAGE,
  VIRTUAL_USER_SIGN_IN_OPT_IN_ENV,
  VIRTUAL_USER_SIGN_IN_OPT_IN_VALUE,
  DEV_VIRTUAL_USER_SIGN_IN_ENV,
  resolveVirtualUserSignIn,
} from './virtual-user-sign-in-gate.js'
export type {
  VirtualUserSignInGate,
  VirtualUserSignInReason,
} from './virtual-user-sign-in-gate.js'
export { DEV_SWITCHER_FLAG, devSwitcherOn } from './dev-virtual-users.js'
export type {
  DevVirtualUser,
  DevSignInVirtualUser,
} from './dev-virtual-users.js'

export { provisionVirtualUsers } from './provision-virtual-users.js'
export type {
  VirtualUserOrphanPolicy,
  ProvisionVirtualUsersOptions,
  ProvisionVirtualUsersResult,
  ProvisionVirtualUsersServices,
} from './provision-virtual-users.js'
export {
  pikkuDelegatedAuth,
  DELEGATED_PROVIDER_ID,
} from './delegated-auth-plugin.js'
export type {
  DelegatedAuthOptions,
  DelegatedCredentials,
  UpstreamIdentity,
} from './delegated-auth-plugin.js'
export { betterAuthOAuthAccessToken } from './auth-session-oauth.js'
export type {
  BetterAuthOAuthAccessTokenOptions,
  OAuthAccessTokenPayload,
  OAuthTokenIssuer,
} from './auth-session-oauth.js'
export { betterAuthStatelessSession } from './auth-session-stateless.js'
export { STATELESS_COOKIE_CACHE_MAX_AGE } from './stateless-cookie-default.js'
export type {
  BetterAuthStatelessSessionOptions,
  CookieCacheStrategy,
  StatelessCookieCacheOptions,
} from './auth-session-stateless.js'
export { betterAuthStoreSession } from './auth-session-store.js'
export type {
  BetterAuthStoreSessionOptions,
  SessionTransport,
  StoredSession,
} from './auth-session-store.js'
export { inMemorySessionStore, prefixedSessionStore } from './session-store.js'
export type {
  AuthSessionStorage,
  InMemoryAuthSessionStorage,
} from './session-store.js'
export { verifySessionCredential } from './session-credential.js'
export { pikkuBetterAuth, PIKKU_BETTER_AUTH } from './define-auth.js'
export type {
  PikkuBetterAuthFactory,
  BetterAuthInstance,
} from './define-auth.js'
export { BetterAuthCredentialService } from './better-auth-credential.service.js'
export type { BetterAuthCredentialServiceOptions } from './better-auth-credential.service.js'
export { credentialOAuthProviders } from './credential-oauth-providers.js'
export type {
  CredentialOAuth2Configs,
  CredentialOAuthProvider,
  CredentialOAuthSecretReader,
} from './credential-oauth-providers.js'
export {
  pikkuCredentialOAuth,
  findPlatformUserId,
  ReservedPlatformEmailError,
  PLATFORM_USER_EMAIL,
  PLATFORM_USER_ID,
} from './credential-oauth.plugin.js'
export type {
  CredentialOAuthOptions,
  CredentialOAuthSession,
} from './credential-oauth.plugin.js'
export {
  applyOAuthProxy,
  resolveOAuthProxyConfig,
  OAUTH_PROXY_SECRET_ID,
  OAUTH_PROXY_URL_VARIABLE,
  OAUTH_PROXY_KEY_ID_VARIABLE,
  OAUTH_PROXY_PROVIDERS_VARIABLE,
  OAUTH_PROXY_PROVIDER_IDS,
  OAUTH_PROXY_PLACEHOLDER_CLIENT_SECRET,
} from './oauth-proxy.js'
export type { OAuthProxyConfig } from './oauth-proxy.js'
export { PROVIDER_REGISTRY } from './provider-registry.js'
export type { AuthProvider, AuthProviderDef } from './provider-registry.js'
export { pluginDisplayName } from './plugin-registry.js'
export type { AuthPluginDef } from './plugin-registry.js'
export { AUTH_PLUGIN_RECIPES } from './auth-plugin-recipes.js'
export { AUTH_PLUGIN_OPTIONS, CORE_AUTH_SECTIONS } from './auth-options.js'
export type { AuthOption, AuthCoreSection } from './auth-options.js'
export { AUTH_PLUGIN_COPY } from './auth-plugin-copy.js'
export type { AuthPluginCopy } from './auth-plugin-copy.js'
export type { AuthPluginRecipe } from './auth-plugin-recipes.js'
export {
  authPluginsIn,
  readAuthOptions,
  setAuthOptions,
  setAuthPlugin,
  setAuthPluginOption,
} from './auth-source-edit.js'
export type {
  AuthPluginsIn,
  EditFailure,
  EditFailureReason,
  EditableRecipe,
  OptionTarget,
  OptionValue,
  ReadAuthOptionsResult,
  SetAuthOptionsResult,
  SetAuthPluginResult,
} from './auth-source-edit.js'
export {
  organizationMemberLimit,
  readOrganizationMemberLimit,
} from './organization-member-limit.js'
export {
  addAuthTeamMember,
  cancelAuthInvitation,
  createAuthOrganization,
  createAuthTeam,
  defaultMemberLimit,
  effectiveMemberLimit,
  inviteToAuthOrganization,
  removeAuthOrganizationMember,
  removeAuthTeamMember,
  resendAuthInvitation,
  setAuthOrganizationMemberLimit,
  setAuthOrganizationMemberRole,
} from './admin-organizations.js'
export {
  revokeAuthOAuthClientTokens,
  rotateAuthOAuthClientSecret,
  setAuthOAuthClientDisabled,
  setAuthOAuthClientOwner,
} from './admin-oauth-clients.js'
