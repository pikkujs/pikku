/**
 * Edits to a `pikkuBetterAuth(...)` file: turn a better-auth plugin or one of
 * its settings on and off as a deterministic text edit. Dependency-free (no
 * better-auth, no TypeScript compiler): `@pikku/code-edit/auth-source-edit`.
 */
export { AUTH_PLUGIN_RECIPES } from './recipes.js'
export type { AuthPluginRecipe } from './recipes.js'
export { AUTH_PLUGIN_OPTIONS, CORE_AUTH_SECTIONS } from './options.js'
export type { AuthOption, AuthCoreSection } from './options.js'
export {
  authPluginsIn,
  readAuthOptions,
  setAuthOptions,
  setAuthPlugin,
  setAuthPluginOption,
} from './editor.js'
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
} from './editor.js'
