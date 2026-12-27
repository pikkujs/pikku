/**
 * @pikku/deploy-standalone — Standalone deploy adapter for Pikku.
 *
 * Bundles the entire project into a single unit and ships it as a
 * self-contained executable compiled with `bun build --compile --aot`
 * (`@pikku/bun-server`).
 */

import {
  StandaloneProviderAdapter,
  type StandaloneProviderAdapterOptions,
} from './adapter.js'

export { bunCompileArgs } from './bun-compile.js'
export { StandaloneProviderAdapter }
export type { StandaloneProviderAdapterOptions } from './adapter.js'

export const createAdapter = (options?: StandaloneProviderAdapterOptions) =>
  new StandaloneProviderAdapter(options)
