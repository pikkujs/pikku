/**
 * Bundler abstraction.
 *
 * A `Bundler` turns a deployment manifest's units into self-contained bundles.
 * The shared orchestration (dead-module stubbing, dependency extraction,
 * package.json + hashing) lives in `BaseBundler`; `BunBundler` (Bun.build) and
 * `NodeBundler` (esbuild) supply only the compile step. `services.ts` picks one
 * from `deploy.bundler` and injects it.
 */

import type {
  DeploymentManifest,
  DeploymentUnit,
  BundleOutput,
} from './types.js'

/**
 * Inputs the shared orchestration hands to a backend's runtime-specific compile
 * step. The backend writes `bundlePath` (and `${bundlePath}.map` when
 * `sourcemap`) itself and returns the external packages + optional metafile.
 */
export interface CompileInput {
  unitName: string
  entryPath: string
  bundlePath: string
  projectDir: string
  platform: 'node' | 'neutral' | 'browser'
  format: 'esm' | 'cjs'
  externals: string[]
  aliases?: Record<string, string>
  define?: Record<string, string>
  /** ESM require/__filename/__dirname shim, or undefined when not needed. */
  bannerJs?: string
  sourcemap: boolean
  emitMetafile: boolean
  /** Regexes for modules to replace with an empty module. */
  deadPatterns: RegExp[]
  /**
   * Whether the compile may rename identifiers. False when the bundle is an
   * INPUT to a second bundler rather than the shipped artifact — see
   * `getMangleIdentifiers` on the provider adapter.
   */
  mangleIdentifiers: boolean
  /**
   * Write each lazily imported module to its own `bundle.chunk-*.js` beside
   * `bundlePath`. They share its directory so that `import.meta.url` and
   * `__dirname` mean the same in a chunk as in the entry.
   */
  splitting: boolean
  /** Which builds of a package to take first, by its `exports` conditions. */
  conditions?: string[]
  /** Where import paths are mapped. Bun finds it by itself, except in a compiled pikku. */
  tsconfig?: string
  /**
   * Compile in a new process. Bun remembers for as long as it runs which
   * folders were not there, so code generated a moment ago may not find its
   * packages in the process that generated it.
   */
  ownProcess?: boolean
}

export interface CompileResult {
  /** Real npm package names kept external — drive the unit's package.json. */
  externalPackages: Set<string>
  /** Stringified metafile when `emitMetafile` was set; otherwise undefined. */
  metafileJson?: string
}

export interface BundleUnitsOptions {
  externals?: string[]
  aliases?: Record<string, string>
  define?: Record<string, string>
  platform?: 'node' | 'neutral' | 'browser'
  format?: 'esm' | 'cjs'
  noRequireShim?: boolean
  sourcemap?: boolean
  emitMetafile?: boolean
  stubModules?: string[]
  /** Defaults to true; see {@link CompileInput.mangleIdentifiers}. */
  mangleIdentifiers?: boolean
  /** Defaults to false; see {@link CompileInput.splitting}. ESM on node only. */
  splitting?: boolean
  resolveOutputDir?: (unit: DeploymentUnit, baseOutputDir: string) => string
}

export interface Bundler {
  /** One entry into one file. */
  compile(input: CompileInput): Promise<CompileResult>
  bundleUnits(
    projectDir: string,
    manifest: DeploymentManifest,
    entryFiles: Map<string, string>,
    outputDir?: string,
    options?: BundleUnitsOptions
  ): Promise<BundleOutput>
}
