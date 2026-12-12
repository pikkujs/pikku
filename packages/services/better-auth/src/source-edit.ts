/**
 * The dependency-free entry for tools that edit a project's auth file: the
 * plugin recipes and the source editor, without better-auth or anything else
 * loaded. `@pikku/better-auth/source-edit`.
 */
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
