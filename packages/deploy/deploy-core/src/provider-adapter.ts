/**
 * Provider adapter interface for the deploy pipeline.
 *
 * Each provider (Cloudflare, AWS, etc.) implements this to handle
 * the provider-specific parts of deployment: entry generation,
 * infrastructure manifests, and config files.
 *
 * The generic pipeline handles: analysis, codegen, bundling, plan/apply.
 */

import type { EntryPlatformServices } from './entry-lifecycle.js'
import type { DeploymentManifest, DeploymentUnit } from './manifest.js'
import type { RuntimeProfile } from './runtime-profile.js'
import type { RuntimeTier } from './runtime-tier.js'

export interface EntryGenerationContext {
  /** Full inspector service set when the deployment bundles the entire application. */
  requiredServices?: ReadonlySet<string>
  /** The unit being generated */
  unit: DeploymentUnit
  /** Absolute path to the unit's output directory */
  unitDir: string
  /** Relative path to the unit's pikku-bootstrap.gen.js */
  bootstrapPath: string
  /** Import statement for createConfig */
  configImport: string
  /** Variable name for createConfig */
  configVar: string
  /** Import statement for createSingletonServices */
  servicesImport: string
  /** Variable name for createSingletonServices */
  servicesVar: string
  /** Import statement for SingletonServices type (or empty string) */
  singletonServicesImport: string
  /** Type expression for Partial<SingletonServices> (or fallback) */
  servicesType: string
  /**
   * `import mcpJson from '…/mcp.gen.json' with { type: 'json' }` when the unit
   * has a non-empty mcp.gen.json, else ''. Pair with `mcpServerOption`.
   */
  mcpImport: string
  /**
   * `'mcpJson, '` to splice into the PikkuNodeHTTPServer *third* (options) arg —
   * the server reads `this.options.mcpJson`, NOT the first config arg — so it
   * mounts /mcp. Else ''. Empty is safe — trailing commas are valid.
   */
  mcpServerOption: string
  /**
   * The mount for a frontend the deploy is serving from the server's own
   * origin, or undefined when the project configured none.
   *
   * Only the mount's shape travels here — where the built files end up is the
   * provider's business, because it differs per runtime: node reads a directory
   * copied beside the bundle, while a compiled bun binary has no directory at
   * all and reads an embedded asset map instead.
   */
  frontend?: {
    urlPrefix: string
    spaFallback: boolean
    /**
     * The frontend renders on the server: the asset manifest also exports
     * `frontendServer`, whose `fetch(request)` answers every unclaimed request.
     */
    ssr?: boolean
  }
  /**
   * The project's own version, for the artifact to report as its own.
   *
   * An operator holding a bundle on a machine has no other way to tell which
   * build it is — there is no manifest to read and no registry to ask — and
   * "which version is actually running" is the first question of every
   * incident.
   */
  version?: string
  /**
   * Whether the build staged `deploy.embed` files, which the entry exports to
   * the app as `PIKKU_EMBEDDED_<NAME>` paths.
   */
  embedded?: boolean
  /**
   * The database the generated entry has to open for itself, or undefined when
   * the project has none.
   *
   * A hosted runtime hands `kysely` to `createSingletonServices` — `pikku dev`
   * builds one, and a Cloudflare deploy binds one — so app code is written
   * expecting it and typically throws without it. A standalone artifact has no
   * such host: it IS the runtime, and until this existed it started an app whose
   * services factory had nothing to connect to.
   *
   * Only the engine and where to find the coercion map travel here. Which
   * dialect package to import, and how to reach the database, is the provider's
   * business — a compiled bun binary and a node bundle do not open SQLite the
   * same way, and Postgres is reached by URL rather than by path at all.
   */
  db?: {
    engine: 'sqlite' | 'postgres'
    /**
     * Import specifier for the generated `coercionMap`, relative to unitDir.
     *
     * Absent when the app generates no coercion map. It is not a SQLite
     * concern: the map is built from the column kinds in `db/tables.ts` rather than from the
     * dialect, and a Postgres app that annotates a column needs it attached for
     * the same reason.
     */
    coercionImportPath?: string
    /**
     * Import specifier for the JSON of everything the project declares, which
     * `db update` compares the database with. Absent unless the provider sets
     * `bundlesDeclaredSchema`.
     */
    declaredSchemaImportPath?: string
    /**
     * File names of the loadable SQLite extensions the build staged into
     * `<unitDir>/sqlite-extensions/`, from `db.sqliteExtensions` (sqlite-vec's
     * `vec0` by default). SQLite only; absent when there are none.
     *
     * Beside the directory is `sqlite-extensions.gen.js`, which embeds each
     * one with `with { type: 'file' }` for a runtime that compiles to a single
     * binary.
     */
    sqliteExtensions?: string[]
    /**
     * File name of the libsqlite3 the build staged beside the extensions, for a
     * runtime that must be pointed at one before it opens a database — bun on
     * macOS, whose own is Apple's and cannot load extensions. Also embedded by
     * `sqlite-extensions.gen.js`. Absent everywhere else.
     */
    sqliteLibrary?: string
  }

  /**
   * The local content service the generated entry has to build for itself, or
   * undefined when the project configures no `content`.
   *
   * `pikku dev` and `pikku serve` hand the app a `LocalContent`; a standalone
   * artifact is its own runtime, so without this its `content` service is
   * absent and every `!!content` permission answers 403. Only what the build
   * decides travels: the routes and the size limit. Where files are kept is
   * the artifact's host's business, as with the database.
   */
  content?: {
    uploadUrlPrefix: string
    assetUrlPrefix: string
    /** The most one upload may hold, such as `10mb`. Absent for the service's default. */
    sizeLimit?: string
  }

  /**
   * The column coercion map `pikku db migrate` generated into
   * `db/coercion.gen.ts`, or undefined when the app has none.
   *
   * It travels as data rather than as an import path because the providers
   * that apply it emit it as a literal into an entry bundled away from the
   * functions package. It is the same map `pikku dev` attaches, so a deployed
   * query returns the Date, boolean and parsed JSON values it does locally.
   */
  coercionMap?: Record<
    string,
    Record<string, 'date' | 'bool' | 'json' | 'bigint'>
  >

  /**
   * The app's `pikkuServerLifecycle` export, when it declares one.
   *
   * Only `pikku dev` and `pikku serve` have ever called these hooks, so an app
   * that seeds its first admin account or opens a connection pool in
   * `beforeStart` did that in development and silently skipped it everywhere it
   * was actually deployed. A generated entry is the app's real host and owes it
   * the same lifecycle the dev server gives it.
   */
  lifecycle?: {
    /** Import specifier for the lifecycle module, relative to unitDir. */
    importPath: string
    /** The exported name to call the hooks on. */
    variable: string
  }

  /**
   * The generated file holding the services selected for this unit, written
   * beside the entry by the pipeline. Undefined when none was selected, in
   * which case the entry builds no services at all.
   */
  platformServices?: EntryPlatformServices
}

export type FrontendKind = 'spa' | 'static' | 'ssr'

/** The frontend kinds a provider can host, and whether it can embed one. */
export interface FrontendSupport {
  readonly kinds: readonly FrontendKind[]
  /** Can ship a `serve` frontend inside the backend's own bundle. */
  readonly embedded?: boolean
}

export interface FrontendDeployContext {
  name: string
  kind: FrontendKind
  /** The built output, `pikku app build`'s `dist`. */
  dir: string
  projectId: string
  logger: { info(msg: string): void; error(msg: string): void }
}

export interface ProviderAdapter {
  /** Provider name (e.g. 'cloudflare', 'aws') */
  readonly name: string

  /** Subdirectory name under .deploy/ (e.g. 'cloudflare') */
  readonly deployDirName: string

  /** The values `pikku deploy apply --runtime` accepts. Absent means none. */
  readonly supportedRuntimes?: readonly string[]

  /**
   * When true, skips per-unit decomposition and bundles everything
   * into a single unit using the project's full .pikku/ directory.
   * Used by standalone adapter.
   */
  readonly singleUnit?: boolean

  /** Absent means the provider hosts no frontend. */
  readonly frontends?: FrontendSupport

  /**
   * Host a built frontend that is not embedded in a backend bundle. A provider
   * that lists `frontends.kinds` and leaves this out can only embed.
   */
  deployFrontend?(ctx: FrontendDeployContext): Promise<void>

  /**
   * Whether the provider's workflow runtime needs synthesized per-step
   * dispatch queues. Defaults to `true`.
   *
   * - `true` (default): The deploy pipeline synthesizes a `wf-orchestrator-*`
   *   queue and a `wf-step-*` queue for every workflow step, plus producer
   *   bindings, so the workflow runtime can fan out via queues.
   * - `false`: No synthetic workflow queues are emitted into the manifest
   *   or per-unit codegen. Use this when the provider's workflow runtime
   *   dispatches steps natively (e.g. Cloudflare's Durable-Object-based
   *   `CloudflareWorkflowService`, where the orchestrator DO advances
   *   steps directly without a queue hop). Queues created via explicit
   *   `wireQueue(...)` user code are unaffected.
   */
  readonly workflowQueues?: boolean

  /**
   * Whether the generated entry builds the `content` service from
   * `EntryGenerationContext.content`. A provider that does not leaves it to
   * `--platformServices`, and the build says so when a project configures
   * `content` and neither supplies it.
   */
  readonly buildsLocalContent?: boolean

  /**
   * Whether a serverless unit's bootstrap defers its addons' function and
   * schema registration to an exported `loadAddons()`, which the provider's
   * entry awaits before building services. For runtimes that cap the CPU a
   * script may spend at startup, where evaluating an addon's whole surface
   * fails the deploy. Defaults to `false`.
   */
  readonly lazyAddonRegistration?: boolean

  /**
   * Whether the artifact answers `db update`, so the build has to work out what
   * the project declares and hand it to the entry as
   * `EntryGenerationContext.db.declaredSchemaImportPath`.
   */
  readonly bundlesDeclaredSchema?: boolean

  /**
   * Whether the artifact opens SQLite through a libsqlite3 it has to carry
   * itself. True for a compiled bun binary: on macOS bun otherwise opens
   * Apple's SQLite, which cannot load extensions, so the build ships the host's
   * own libsqlite3 and the entry points bun at it before the first open.
   */
  readonly bundlesSqliteLibrary?: boolean

  /**
   * Whether the artifact carries the `bundle.chunk-*.js` files a split build
   * writes beside `bundle.js`. Leave it unset for a provider that uploads
   * `bundle.js` alone: the first lazy import would fail at runtime.
   */
  readonly shipsBundleChunks?: boolean

  /**
   * Generate the entry file source for a deployment unit.
   * Called once per unit.
   */
  generateEntrySource(ctx: EntryGenerationContext): string

  /**
   * Generate the entry file source for a `target: 'server'` (container) unit.
   *
   * Optional. When a provider implements it, the deploy pipeline uses it
   * instead of the provider-agnostic `generateServerEntrySource`, so the
   * provider can inject the SAME platform services (kysely, secrets, …) into
   * the container that it injects into its serverless workers — sourcing the
   * bindings from `process.env` instead of a runtime `env` object. When
   * omitted, the pipeline falls back to the generic generator (no platform
   * injection), which is correct for providers whose containers carry no
   * platform services.
   */
  generateServerEntrySource?(ctx: EntryGenerationContext): string

  /**
   * The import specifier of the host's module exporting
   * `createPlatformServices(env, services, { requiredServices })`, or several
   * in the order they run. They run before the app's `createSingletonServices`,
   * each over what the ones before it returned, and what they return is merged
   * over what the entry holds. A host swaps a vendor by returning its own
   * service. A module may also export a `serverLifecycle`, which the entry
   * runs around the app's own. A provider that names one must import
   * `ctx.platformServices` in the entries it generates, and run its
   * `serverLifecycle` export.
   *
   * It is also called once without `ctx`, before anything builds, to check
   * that the modules a host passed with `--platformServices` are taken: a
   * provider that takes them returns them whatever the context.
   */
  platformServicesModule?(
    ctx?: EntryGenerationContext
  ): string | readonly string[] | undefined

  /**
   * Generate provider-specific config files per unit (e.g. wrangler.toml).
   * Returns a map of filename → content to write into the unit directory.
   */
  generateUnitConfigs(
    unit: DeploymentUnit,
    manifest: DeploymentManifest,
    projectId: string
  ): Map<string, string>

  /**
   * Generate provider-level infrastructure manifest (e.g. infra.json).
   * Returns file content, or null if not applicable.
   */
  generateInfraManifest(manifest: DeploymentManifest): string | null

  /**
   * What the provider's runtime offers a unit at `tier`: compat date and flags,
   * the Node built-ins it supplies (keyed by that date), the ones the build
   * stubs, and the bundle externals. One source for everything that used to be
   * spread over the uploader, the config generator and the bundler options.
   *
   * With no `tier`, the provider's default (what its units run at today). The
   * deploy pipeline verifies each unit against this profile before any alias or
   * stub is applied. Omit it and units are not verified.
   */
  getRuntimeProfile?(tier?: RuntimeTier): RuntimeProfile

  /**
   * External modules for esbuild bundling.
   * Defaults to ['node:*'] if not provided.
   */
  getExternals?(): string[]

  /**
   * Regex sources for modules to stub to `export {}` during bundling — modules
   * this provider's runtime never executes (e.g. the `postgres` driver on CF
   * Workers, which use a libsql/Turso dialect). Unlike `getExternals`, a stub
   * removes the bytes entirely rather than leaving a runtime import to resolve.
   */
  getStubModules?(): string[]

  /**
   * Module aliases for esbuild bundling (e.g. { crypto: 'node:crypto' }).
   * Used to remap bare imports to platform-compatible paths.
   */
  getAliases?(): Record<string, string>

  /**
   * esbuild define map for compile-time constants (e.g. { 'process.env.NODE_ENV': '"production"' }).
   */
  getDefine?(): Record<string, string>

  /**
   * esbuild platform target. Defaults to 'node'.
   * Cloudflare Workers should use 'neutral'.
   */
  getPlatform?(): 'node' | 'neutral' | 'browser'

  /**
   * esbuild output format. Defaults to 'esm'.
   * pkg requires 'cjs' for standalone binaries.
   */
  getFormat?(): 'esm' | 'cjs'

  /**
   * Whether the bundler may rename identifiers. Defaults to true, which is
   * right whenever `bundle.js` is the artifact that runs.
   *
   * Return false when the bundle is fed to a SECOND bundler, because the two
   * renamers do not agree on what is safe. `bun build --compile` renamed the
   * parameter of a mangled `wireCLI` to `t6` — the name esbuild had already
   * given the top-level `registerCLICommands` that same function calls — so
   * every compiled bun binary died at boot on `t6 is not a function`. The
   * second pass mangles anyway, so nothing is lost but an intermediate file
   * being larger on disk.
   */
  getMangleIdentifiers?(): boolean

  /**
   * Skip the createRequire banner. CF Workers should return true —
   * `import.meta.url` is undefined there and the banner crashes at boot.
   */
  getNoRequireShim?(): boolean

  /**
   * Generate additional provider-level config files (e.g. serverless.yml).
   * Returns a map of filename → content to write into the deploy directory.
   */
  generateProviderConfigs?(manifest: DeploymentManifest): Map<string, string>

  /**
   * Emit any provider-specific artifacts that aren't tied to a single user
   * unit — e.g. a synthesized proxy Worker that fronts a CF Container.
   * Called after the infra manifest is written so providers can read it
   * and key off resources that were provisioned in earlier steps.
   */
  emitSideArtifacts?(options: {
    buildDir: string
    manifest: DeploymentManifest
    logger: { info(msg: string): void; error(msg: string): void }
  }): Promise<void>

  /**
   * Deploy the built artifacts to the provider.
   * Optional — if not implemented, the CLI just outputs the build directory.
   */
  deploy?(options: {
    buildDir: string
    logger: { info(msg: string): void; error(msg: string): void }
    onProgress?: (step: string, detail: string) => void
  }): Promise<{
    success: boolean
    /** Names of the deployed units, as they appear on the provider. */
    workersDeployed?: string[]
    /** Identifiers of the resources provisioned for this deploy. */
    resourcesCreated?: string[]
    errors: Array<{ step: string; error: string }>
  }>
}
