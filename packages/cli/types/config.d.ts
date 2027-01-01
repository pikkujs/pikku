import type { InspectorFilters } from '@pikku/inspector'
import type { OpenAPISpecInfo } from '@pikku/inspector'
import { PikkuWiringTypes } from '@pikku/core/types'

/**
 * Whether a generated surface exists and where it is written.
 *
 * `true` enables it at the path derived from `pikkuDir`; an object enables it
 * and overrides that path. It says nothing about who may call the surface —
 * authentication is declared on the function, its wiring, its scopes and its
 * addon, and is enforced there on every call. A scaffold flag that also opened
 * or closed the door would only stack a coarser gate in front of that one.
 *
 * A bare string is refused by the loader rather than reinterpreted: under this
 * shape a string could plausibly mean a path, so guessing one would be worse
 * than failing. So is any key other than `path` — including `auth`, which this
 * type carried once and some configs still do, and which would otherwise load
 * clean while configuring nothing. See `resolveScaffoldFeature`.
 */
export type PikkuScaffoldFeature<Options extends object = {}> =
  | boolean
  | ({
      /** Write the generated file here instead of deriving it from `pikkuDir`. */
      path?: string
    } & Options)

/**
 * Options a scaffold feature takes beyond `path`. `true` means every default
 * below, so a config that only ever set `true` is unchanged.
 */
export type PikkuAnalyticsScaffoldOptions = {
  /**
   * Generate an origin lock on `POST /analytics` (`analytics-origin.gen.ts`):
   * a request whose `Origin` is not this app's own or listed in `CORS_ORIGINS`
   * is refused with a 403, and a request with no `Origin` is refused too.
   * Defaults to true. Set false for an app with native clients, which send no
   * `Origin`. Implies the shared `allowedOrigins` helper and the `CORS_ORIGINS`
   * variable (`cors/cors-origins.gen.ts`), generated even without `scaffold.cors`.
   */
  originLock?: boolean
}

export type PikkuFlowScaffoldOptions = {
  /**
   * The functions `flow:fanout` may run for an item, as `wireAddon`'s
   * `functionGrants` takes them. Defaults to none.
   */
  functionGrants?: string[]
}

export type PikkuCorsScaffoldOptions = {
  /**
   * The dev server port used for the localhost fallbacks when `CORS_ORIGINS`
   * is unset. Defaults to the port of the primary frontend's `dev` block (else
   * the first frontend with one), else 7104.
   */
  port?: number
}

export interface PikkuCLICoreOutputFiles {
  // Base directory: always `.pikku/` beside pikku.config.json, not a config key
  outDir: string

  // Schema and types
  schemaDirectory: string
  /** The custom types every typed map imports, emitted once rather than per map, at `.pikku/pikku-custom-types.gen.d.ts`. Derived, not a config key. */
  customTypesDeclarationFile: string

  // Function definitions
  functionsFile: string
  functionsMetaFile: string
  functionsMetaJsonFile: string
  functionTypesFile: string

  // HTTP
  httpWiringsFile: string
  httpWiringMetaFile: string
  httpWiringMetaJsonFile: string
  httpContractsMetaJsonFile: string
  httpContractsMetaFile: string
  httpMapDeclarationFile: string
  httpTypesFile: string

  // Messaging
  messagingWiringFile: string
  messagingWiringMetaFile: string
  messagingWiringMetaJsonFile: string

  // Channels
  channelsWiringFile: string
  channelsWiringMetaFile: string
  channelsWiringMetaJsonFile: string
  channelContractsMetaJsonFile: string
  channelContractsMetaFile: string
  channelsMapDeclarationFile: string
  channelsTypesFile: string

  // RPC Internal
  rpcInternalWiringMetaFile: string
  rpcInternalWiringMetaJsonFile: string
  rpcInternalMapDeclarationFile: string

  // RPC Exposed
  rpcMapDeclarationFile: string

  // RPC Remote — the `remote: true` surface a wireRemoteAddon consumer imports
  rpcRemoteMapDeclarationFile: string

  // Mesh RPC workers (derived from scaffold.pikkuDir when scaffold.meshRpc is enabled).
  // Optional: left undefined when scaffold.meshRpc is not enabled, so consumers must guard.
  meshRpcWorkersFile?: string
  meshRpcSchemasFile?: string

  // wireAddon for @pikku/addon-flow (derived from scaffold.pikkuDir when scaffold.flow is enabled).
  // Optional: left undefined when scaffold.flow is not enabled, so consumers must guard.
  flowWiringsFile?: string

  // Outgoing webhook delivery worker (derived from scaffold.pikkuDir when scaffold.webhook is enabled).
  // Optional: left undefined when scaffold.webhook is not enabled, so consumers must guard.
  webhookWorkersFile?: string
  webhookSchemasFile?: string

  // Remote job inbox routes (derived from scaffold.pikkuDir when scaffold.remoteJobs is enabled).
  // Optional: left undefined when scaffold.remoteJobs is not enabled, so consumers must guard.
  remoteJobsFile?: string

  // Feature-generated files (derived from scaffold.pikkuDir when enabled)
  publicRpcFile: string
  publicRpcSchemasFile?: string
  // Product-analytics ingest (derived from scaffold.pikkuDir when scaffold.analytics is enabled).
  // Optional: left undefined when scaffold.analytics is not enabled, so consumers must guard.
  analyticsFile?: string
  // The origin lock attached to `/analytics`, beside analyticsFile. Derived with
  // it; whether it is written is scaffold.analytics.originLock (default on).
  analyticsOriginFile?: string
  // CORS middleware (derived from scaffold.pikkuDir when scaffold.cors is enabled).
  corsFile?: string
  // CORS_ORIGINS variable + allowedOrigins helper, beside corsFile. Generated
  // when scaffold.cors or the analytics origin lock needs it.
  corsOriginsFile?: string
  // getAttention and refreshAttention (derived from scaffold.pikkuDir when
  // scaffold.attention is enabled).
  attentionFunctionsFile?: string
  // Their schemas and the refresh variables, beside attentionFunctionsFile.
  attentionSchemasFile?: string
  // The read wire a client asks for its own flags on (derived from
  // scaffold.pikkuDir when scaffold.featureFlags is enabled).
  // Optional: left undefined when the feature is off, so consumers must guard.
  featureFlagsFile?: string
  // The live runs routes, scope and functions (derived from scaffold.pikkuDir
  // when scaffold.otlpRuns is enabled).
  // Optional: left undefined when the feature is off, so consumers must guard.
  otlpRunsFile?: string
  incidentsFile?: string
  messagingFile?: string
  publicAgentFile: string
  publicAgentSchemasFile?: string
  // The admin addon wiring and the workflow-run stream route (derived from
  // scaffold.pikkuDir when scaffold.admin is enabled).
  // Optional: left undefined when scaffold.admin is not enabled, so consumers must guard.
  adminFunctionsFile?: string
  scenariosFunctionsFile: string
  scenariosSchemasFile?: string

  // Where the scaffold is written, absolute and resolved against rootDir.
  // Optional: a hand-built config in a test never goes through that resolution.
  resolvedScaffoldDir?: string

  // Virtual user run/read RPCs (derived from scaffold.pikkuDir when scaffold.virtualUser is enabled).
  // Optional: left undefined when scaffold.virtualUser is not enabled, so consumers must guard.
  virtualUserFunctionsFile?: string
  virtualUserSchemasFile?: string
  workflowRoutesFile: string
  workflowRoutesSchemasFile?: string
  eventsChannelFile: string
  eventsSchemasFile?: string

  // Triggers
  messagingTypesFile: string
  triggersTypesFile: string
  triggersWiringFile: string
  triggersWiringMetaFile: string
  triggersWiringMetaJsonFile: string
  triggerSourcesMetaFile: string
  triggerSourcesMetaJsonFile: string
  /** Verbose-only: the disabled triggers and listener sources the runtime meta leaves out. */
  triggerDeclarationsMetaJsonFile: string

  // Schedulers
  schedulersWiringFile: string
  schedulersWiringMetaFile: string
  schedulersWiringMetaJsonFile: string
  schedulersTypesFile: string

  // Queue processors
  queueWorkersWiringFile: string
  queueWorkersWiringMetaFile: string
  queueWorkersWiringMetaJsonFile: string
  queueMapDeclarationFile: string
  queueTypesFile: string

  // Workflows
  workflowsWiringFile: string
  workflowsWiringMetaFile: string
  workflowsWorkersFile: string
  workflowMapDeclarationFile: string
  scenarioStepMapDeclarationFile: string
  workflowTypesFile: string
  workflowMetaDir: string

  // Scenarios — kept out of the app bootstrap so a deployed server never
  // imports a step body (and whatever a step imports).
  scenarioTypesFile: string
  /** The virtual users a scenario drives — distinct from `scopes/pikku-virtual-users.gen.ts`, which declares them. */
  virtualUsersWiringFile: string
  scenarioStepsFile: string
  scenarioStepsMetaFile: string
  scenarioStepsMetaJsonFile: string
  scenarioWiringsFile: string
  scenarioWiringsMetaFile: string
  scenarioMetaDir: string
  /** Where schemas only a scenario or a step needs are written and registered. */
  scenarioSchemaDirectory: string
  scenarioBootstrapFile: string

  // MCP
  mcpWiringsFile: string
  mcpWiringsMetaFile: string
  mcpWiringsMetaJsonFile: string
  mcpTypesFile: string
  mcpJsonFile: string

  // AI Agent
  agentWiringsFile: string
  agentWiringMetaFile: string
  agentWiringMetaJsonFile: string
  agentTypesFile: string
  agentMapDeclarationFile: string
  modelAliasesFile: string

  // AI Scorer
  scorerWiringsFile: string
  scorerWiringMetaFile: string
  scorerWiringMetaJsonFile: string
  scorerNamesDeclarationFile: string

  // AI Scorer
  scorerWiringsFile: string
  scorerWiringMetaFile: string
  scorerWiringMetaJsonFile: string
  scorerNamesDeclarationFile: string

  // Attention funcs
  attentionFuncWiringsFile: string
  attentionFuncMetaFile: string
  attentionFuncMetaJsonFile: string
  attentionTypesFile: string

  // Checks
  checkTypesFile: string
  checksMetaJsonFile: string

  // Harness
  harnessMetaJsonFile: string
  harnessGateNamesFile: string

  // CLI
  cliWiringsFile: string
  cliWiringMetaFile: string
  cliWiringMetaJsonFile: string
  cliContractsMetaJsonFile: string
  cliContractsMetaFile: string
  cliBootstrapFile: string
  cliTypesFile: string

  // Services
  servicesFile: string

  // Services a local CLI entrypoint boots on top of the app's own, the way
  // `pikku serve` injects them into createSingletonServices
  localServicesFile: string

  // Middleware
  middlewareFile: string
  middlewareGroupsMetaJsonFile: string

  // Middleware authoring surface (the leaf `#pikku/middleware` resolves to)
  middlewareTypesFile: string

  // Config and service factories (the leaf `#pikku/setup` resolves to)
  setupTypesFile: string

  // Permissions, auth gates and credential definitions (part of `#pikku/auth`)
  authGuardsFile: string

  // Permissions
  permissionsFile: string
  permissionsGroupsMetaJsonFile: string

  // Application bootstrap
  bootstrapFile: string

  // Package service factories (for addon packages)
  packageFile: string

  // Addon install surface, for an application (the leaf `#pikku/addon`)
  addonTypesFile: string

  // Addon authoring surface, joining the setup leaf of an addon's own tree
  // (`#pikku/addon/setup`) where an application writes the app-flavoured one
  addonSetupTypesFile: string

  // Error catalogue (the leaf `#pikku/error` resolves to)
  errorTypesFile: string

  // Secrets
  secretTypesFile: string

  // Secrets (typed wrapper for SecretService)
  secretsFile: string

  // Secrets metadata JSON
  secretsMetaJsonFile: string

  // Key pairs (defineKeyPair)
  keyPairTypesFile: string

  // Key pairs (generated KeyPairsMap)
  keyPairsFile: string

  // Key pairs metadata JSON
  keyPairsMetaJsonFile: string

  // Credentials (typed wrapper for CredentialService)
  credentialsFile: string

  // Credentials metadata JSON
  credentialsMetaJsonFile: string

  // Scopes
  scopeTypesFile: string

  // Analytics — the leaf `#pikku/analytics` re-exports `defineAnalyticsEvents`
  // from, so a project declares its events the way it declares scopes and
  // secrets rather than importing out of core.
  analyticsTypesFile: string

  // The leaf `#pikku/utils` re-exports core's general helpers from, such as
  // `parseJson`.
  utilsTypesFile: string

  // The declared events, keyed by name, for an administration surface to read.
  // Written whenever a project declares any, whatever the scaffold says.
  analyticsMetaJsonFile: string
  // The module the bootstrap imports to register the declared event names in
  // runtime state, so a bundle reads them without a filesystem.
  analyticsMetaFile: string

  // Scopes (ScopeId union + declared scope set)
  scopesFile: string

  // Scopes metadata JSON
  scopesMetaJsonFile: string

  // System roles (SystemRoleName union + declared role set)
  rolesFile: string

  // System roles metadata JSON
  rolesMetaJsonFile: string

  // Feature flags (FeatureFlagName union)
  flagsFile: string

  // Feature flags manifest (declared flag set, meta, fallback) — imported by path, not through the leaf
  flagsManifestFile: string

  // Feature flags metadata JSON
  flagsMetaJsonFile: string

  // Addon screens manifest metadata JSON — present when the package calls definePlugin
  screensMetaJsonFile: string

  // Addon screens (lazy imports of each screen) — what the host imports
  screensFile: string

  // definePlugin typed against the package's own functions and message keys (#pikku/screens), for an addon or the main app
  pluginTypesFile: string

  // Host: the addons wired with ui: true and their screens (lazy imports)
  installedAddonsFile: string

  // Host: scopes each ui addon's role is capped to, as plain data for the server
  addonRolesFile: string

  // Virtual users (VirtualUserId union + typed defineVirtualUsers)
  virtualUsersFile: string

  // Virtual users metadata JSON
  virtualUsersMetaJsonFile: string

  // Variables
  variableTypesFile: string

  // Variables (typed wrapper for VariablesService)
  variablesFile: string

  // Variables metadata JSON
  variablesMetaJsonFile: string

  // Caches (generated CachesMap and TypedCacheService)
  cachesFile: string

  // Caches metadata JSON
  cachesMetaJsonFile: string

  outgoingWebhooksFile: string

  outgoingWebhooksMetaJsonFile: string

  // Each webhook source's route and the worker that dispatches its events.
  webhookSourcesFile: string

  webhookSourcesLifecycleFile: string

  webhookSourcesMetaFile: string

  webhookSourcesMetaJsonFile: string
}

/** A platform a native app is built for. */
export type PikkuNativePlatform = 'desktop' | 'android' | 'ios'

/**
 * Makes a frontend an installable app. Written by `pikku app native init`,
 * read by every `pikku app native` command. The native project lives at
 * `<cwd>/src-tauri`.
 */
export type PikkuNativeInput = {
  /**
   * The macOS/iOS bundle id and Android package name. One per app, unique
   * across apps, and fixed after the first store release.
   */
  identifier: string
  /** The name the OS shows. Defaults to the frontend's name, title-cased. */
  productName?: string
  platforms: PikkuNativePlatform[]
  /** Native APIs the app may call — `biometric`, `haptics`, `notification`, … */
  plugins?: string[]
  /**
   * Open this deployed server's origin instead of bundling `dist`. Nothing is
   * shipped with the app, and auth keeps working exactly as in a browser.
   */
  url?: string
  /**
   * Ship the compiled pikku server inside the app and point the window at it.
   * Desktop only; `pikku deploy apply --provider standalone --runtime bun`
   * installs the binary.
   */
  bundleServer?: boolean
}

/** One frontend, as `pikku.config.json` declares it. */
export type PikkuFrontendInput = {
  /** The frontend's project directory, relative to the config file. */
  cwd: string
  /**
   * Its build output, relative to `cwd`. Defaults to `dist`. `pikku app build`
   * produces it; serving and deploying only read it.
   */
  dist?: string
  primary?: boolean
  /**
   * `false` keeps it out of the deploy. An object overrides the project's
   * `deploy.provider` and `deploy.target` for this frontend.
   */
  deploy?: boolean | { provider?: string; target?: 'serverless' | 'server' }
  kind?: 'spa' | 'ssr' | 'static'
  dev?: { command: string[]; port: number; healthPath: string }
  /** Who the app is for, in their own word. */
  serves?: string
  virtualUsers?: string[]
  /**
   * A value for each dynamic route segment (`$postId` → `postId`), so a tool
   * that visits every route — Pikku Studio Cloud's route coverage — can build a real URL.
   */
  routeParams?: Record<string, string>
  planSlug?: string
  /**
   * Serve `dist` from the pikku server's own origin, so the UI and the API
   * share a host and cookies stay first-party. `pikku dev` deliberately
   * ignores it — a frontend dev server owns that job and proxies its API
   * calls back to pikku, which is what makes HMR work. At most one frontend
   * may set it. `true` serves it at the root; an object changes how, and `kind`
   * already says what is served.
   */
  serve?:
    | boolean
    | {
        /** Where the frontend is mounted. Defaults to `/`. */
        urlPrefix?: string
        /**
         * Serve `index.html` for a path under the prefix that no route and no
         * file claimed, so the client-side router can handle it. Defaults to true.
         */
        spaFallback?: boolean
      }
  native?: PikkuNativeInput
}

/** A frontend with its paths made absolute and its defaults filled in. */
export type PikkuFrontend = Omit<PikkuFrontendInput, 'serve'> & {
  cwd: string
  dist: string
  serve?: { urlPrefix: string; spaFallback: boolean }
}

export type PikkuCLIInput = {
  $schema?: string

  rootDir: string
  /** Runtime artifacts directory (dev.db, content, tmp). Resolved relative to rootDir. Defaults to <rootDir>/.pikku-runtime. The PIKKU_RUNTIME_DIR environment variable overrides it for one run. */
  runtimeDir?: string
  /**
   * Content storage shared by every backend: one directory and one size limit,
   * and the buckets that exist. A backend opts in to some of them with
   * `backends.<name>.content.buckets`.
   */
  content?: {
    /** Where files are kept, relative to the project root. */
    contentPath?: string
    /** The most one upload may hold, such as `10mb`. Defaults to `1mb`. */
    sizeLimit?: string
    /** Every bucket the project uses. */
    buckets: string[]
  }
  /**
   * Role marker for a package inside a project's workspace: the one package
   * that owns the wirings and services. The root finds it in the root
   * package.json `workspaces`; at most one package is marked, and a project
   * with none is its own main.
   */
  main?: boolean
  ignoreFiles?: string[]

  /**
   * Fail the build (PKU494) when a function's Zod `input` holds an object other
   * than `z.strictObject`, so a request carrying keys the schema does not declare is
   * refused instead of having them dropped. Default false. `pikku update --update`
   * rewrites `z.object` in the input schemas the inspector found holding one.
   */
  strictObjects?: boolean
  packageMappings: Record<string, string>
  addon?:
    | boolean
    | {
        /**
         * Where the addon has to run. `embedded`: inside an app, sharing its
         * database. `sealed`: on its own, never inside an app. Left out,
         * whoever installs it decides, and `pikku all` records whether it can
         * run sealed. An addon with tables, agents, workflows, harnesses or
         * Studio screens has to say (PKU923).
         */
        extension?: 'embedded' | 'sealed'
        /**
         * What `pikku all` cannot find itself for `sealed/`: all of the addon
         * in one file, for a host that runs it without a network and never
         * gives it the key. Servers are found in variables whose default is an
         * address and in a secret's `allowedHosts`.
         */
        sealed?: {
          /** Servers it may reach besides those, like `https://api.example.com`. */
          addresses?: string[]
          /** The one header its key goes in. Default `authorization`. */
          keyHeader?: string
        }
        /** Permit reviewed SQL for extensions, views, expression indexes and non-B-tree indexes. Default false. Tables and column indexes belong in db/tables.ts. */
        allowSql?: boolean
        categories?: string[]
        icon?: string
        displayName?: string
        description?: string
        serverlessIncompatible?: string[]
        openapi?: {
          version: string
          hash: string
          /** Written by `pikku new addon --camel-case`: method names are camelCased. */
          camelCase?: boolean
          /** Written by `pikku new addon --auth-config`: the addon ships a delegated login or custom auth headers. */
          authConfig?: boolean
        }
      }

  /**
   * Service names `createSingletonServices` is allowed to return even though
   * the host already passed one in. Anything not listed warns at boot, because
   * the host's instance is the configured one and the replacement starts empty.
   */
  allowShadowedServices?: string[]

  /**
   * The language the project's **meta** is authored in — the human-readable
   * prose that lives inside the code rather than in a message catalogue:
   * `description` on functions and steps, `name`/`title` on features and
   * scenarios, step `template` strings, role and virtual user descriptions.
   * A BCP-47 tag; defaults to `en`.
   *
   * It is the language the text in code is written in, and so the base the
   * `i18n/<locale>.json` override files sit on: the meta service returns the
   * text in code when no locale (or this one) is asked for, and overlays
   * `i18n/<locale>.json` per key when another is. A team whose working
   * language is German sets `metaLocale: "de"`, writes German in code, and
   * adds `i18n/en.json` to offer English. An `i18n/<metaLocale>.json` file is
   * refused (PKU382), since there is nothing for it to override.
   *
   * Two things it deliberately does not do:
   *
   * - **It never renames anything.** Identifiers — functions, components,
   *   types, variables, files, database tables and columns — are English
   *   whatever this is set to. `metaLocale: "de"` buys a German `description`,
   *   not a `getUebersicht` or a `vorgang` table.
   * - **It is not the product's UI language.** What the app says to its users
   *   lives in `messages/<locale>.json`, and which language a first-time
   *   visitor is served is `active.json`'s `defaultLocale`. `baseLocale` in
   *   `project.inlang/settings.json` names the message *source* and stays
   *   `en`, or `--add-locale` has no English catalogue to translate from.
   *
   * The name carries the distinction rather than relying on the prose above:
   * a field called `locale`, sitting beside `baseLocale`, `defaultLocale` and
   * `supportedLocales`, reads as the app's runtime locale — which is exactly
   * the confusion that produced the German-identifiers build this field was
   * added to prevent.
   */
  metaLocale?: string

  tsconfig: string

  /**
   * Frontend glue written into the frontend's own source. The clients
   * themselves (fetch, websocket, rpc, react-query, realtime, queue, scopes)
   * are not configured: `pikku all` generates them for every backend into
   * `.pikku/sdk/<backend>/exposed/`.
   */
  clientFiles?: {
    /**
     * Emit the frontend's record types here: `RPCInput<Name>`, `RPCOutput<Name>`,
     * `FlattenedRPCMap`, and `AnalyticsEvent` when `scaffold.analytics` is on.
     * Import paths are computed from this config, so a component never reaches
     * into the functions package.
     */
    typesFile?: string
    /**
     * Emit `apiUrl()`, `basePath()` and `appHref()` here: the API base from
     * `VITE_API_URL`, falling back to the page origin plus `/api`.
     */
    envFile?: string
    /**
     * Emit `rpc()` here, a PikkuRPC client for code outside React (route
     * `beforeLoad` gates) that forwards the request's cookie during SSR.
     * TanStack Start only. Requires `rpcWiringsFile` and `envFile`.
     */
    rpcFile?: string
    /**
     * Emit the Better Auth client glue here: sign-in/out/up, password reset, the
     * session cookie refresh and the `requireAuthentication` /
     * `redirectIfAuthenticated` route gates, built on `@pikku/better-auth/client`.
     * TanStack Router only. Requires `rpcFile`, `envFile` and a `getSession`
     * function; where people are sent is set by `clientAuth`.
     */
    authClientFile?: string
    nextBackendFile?: string
    nextHTTPFile?: string
    /**
     * Transport used by the generated nextBackendFile wrapper.
     * - `'local'` (default): function code is loaded in-process via bootstrap +
     *   createSingletonServices. Required for Node/dev runs.
     * - `'worker-rpc'`: SSR dispatches every call through an injected `Fetcher`
     *   ({ fetch(req): Promise<Response> }). Function code is NOT bundled into
     *   the SSR worker. Pair with `nextBackendFetcherImport` to point at your
     *   resolver module.
     * - `'http'`: SSR dispatches every call through the generated `PikkuFetch`
     *   client. Use this when your Next app should call a separately running
     *   local/server API instead of importing function code in-process.
     */
    nextBackendTransport?: 'local' | 'worker-rpc' | 'http'
    /**
     * Module that exports a `fetcher: Fetcher` (or default export) used by the
     * worker-RPC variant of the next backend wrapper. Resolved relative to
     * `nextBackendFile`. Required when `nextBackendTransport === 'worker-rpc'`.
     */
    nextBackendFetcherImport?: string
    /**
     * Emit a TanStack Start server-function shim into this file. The shim
     * exports `makeApi(): PikkuRPC` — a typed caller over the generated RPC map
     * for use in Start loaders, actions and components. It reads the API base
     * URL from `import.meta.env.VITE_API_URL` (throws if unset). Requires
     * `rpcWiringsFile` (where the `PikkuRPC` class is generated).
     */
    tanstackStartFile?: string
  }

  /** Where the generated Better Auth client (`clientFiles.authClientFile`) sends people. */
  clientAuth?: {
    /** Where a signed-out visitor is sent. Default `/auth/login`. */
    loginPath?: string
    /** Where a signed-in visitor lands. Default `/`. */
    homePath?: string
    /** Where the emailed password-reset link lands. Default `/auth/reset-password`. */
    resetPasswordPath?: string
  }

  /** Settings for the i18n checks `pikku validate` runs. */
  i18n?: {
    /** Workspace-relative path prefixes the jsx-literal-text and jsx-literal-prop checks skip, e.g. a developer tool that is not shipped to people. */
    ignore?: string[]
  }

  /** Settings that may change or go in any release. */
  experimental?: {
    /**
     * Every addon wired with `wireRemoteAddon` is reached over the internet,
     * never on the same computer. The generated `usePikkuQuery` and
     * `usePikkuInfiniteQuery` then read them with `networkMode: 'online'`, so
     * those reads wait while offline even when the app's `QueryClient` says
     * `'always'`. Default false.
     */
    remoteAddonAlwaysRemote?: boolean
  }

  /**
   * The registry `pikku all` and `pikku update` resolve versioned `wireRemoteAddon`
   * packages (`package: '@scope/name@^1.4.0'`) against. Defaults to
   * `https://api.appi.studio`.
   */
  registry?: string

  /** Settings for deploying this project on Pikku Pikku Studio Cloud. */
  cloud?: {
    /**
     * The Pikku Studio Cloud project this checkout belongs to. Optional: without it the
     * CLI finds the project from the git remote and writes the id here,
     * uncommitted. `PIKKUSTUDIO_PROJECT_ID` overrides it.
     */
    projectId?: string
  }

  /**
   * Every frontend in the project, by name — the one list of apps. An entry
   * with `serve` is mounted on the pikku server; one with `native` is packaged
   * as an installable app. Managed by `pikku app`.
   */
  frontends?: Record<string, PikkuFrontendInput>

  /**
   * Names of the workspace packages that are block libraries, so
   * `pikku validate` checks their `src/blocks`. A name that matches no package
   * is an error.
   */
  blocks?: string[]

  /**
   * Path to write the generated Better Auth wiring file (auth.gen.ts).
   * The CLI inspects this file and its generated siblings (auth-secrets.gen.ts,
   * auth-middleware.gen.ts) explicitly, so they may sit outside sourceDirs.
   * Example: "src/auth.gen.ts"
   */
  authFile?: string

  /**
   * Path to write the generated typed `pikkuBetterAuth` re-export (auth.types.ts).
   * Defaults to `.pikku/auth/auth.types.ts`. Re-exported from `#pikku` so
   * user code can `import { pikkuBetterAuth } from '#pikku'` with project-typed services.
   */
  authTypesFile?: string

  /**
   * Path to write the generated Better Auth metadata (auth-meta.gen.json) —
   * the enabled social providers and plugins the console SSO page reads via
   * getAuthProviders. Defaults to `.pikku/auth/pikku-auth-meta.gen.json`.
   */
  authMetaJsonFile?: string

  openAPI?: {
    outputFile: string
    additionalInfo: OpenAPISpecInfo
  }

  schema?: {
    additionalProperties?: boolean
    supportsImportAttributes?: boolean
  }

  db?: {
    engine?: 'sqlite' | 'postgres'
    pgVersion?: number

    /**
     * The postgres schema the generated runtime migrations create their tables
     * in. Defaults to none, which lands them wherever `search_path` points.
     *
     * For a project that keeps everything in one namespace — `app`, say. Without
     * it `pikku db generate` emits unqualified `create table`, which against the
     * default `search_path` of `"$user", public` writes a second copy of every
     * runtime table into `public` alongside the ones already in `app`.
     *
     * Postgres only: sqlite has one schema to be in, and its `REFERENCES` clause
     * takes a bare table name, so qualified DDL does not compile there.
     */
    schema?: string

    /**
     * Schema whose qualifier is dropped from the generated Kysely types, so
     * `app.user` is queried as `selectFrom('user')` and typed as `User` rather
     * than `AppUser`. Usually the same value as `schema`. Tables in any other
     * schema stay fully qualified; where dropping the qualifier would collide
     * with another table, that table keeps it and the codegen warns (PKU485).
     *
     * Not implied by `schema`, because the key is what Kysely puts in the SQL:
     * set this only for a schema the connection's `search_path` resolves, or
     * every query compiles and then fails to find its table at runtime.
     */
    defaultSchema?: string

    /**
     * Postgres extensions the CLI's embedded PGlite databases must load — the
     * local dev database, and the shadow one every `db` command migrates to type
     * and diff a schema.
     *
     * `pgcrypto` and `vector` (pgvector) are always loaded and need no entry.
     *
     * A bare name is one of PGlite's bundled contrib extensions (`hstore`,
     * `citext`, `uuid_ossp`, …) and needs nothing installed. Anything else is a
     * package the project depends on. Declaring `@electric-sql/pglite-pgvector`
     * here as well loads the project's copy in place of the CLI's.
     *
     * Needed even when the project runs against a Postgres server that already
     * has the extension: the shadow database is PGlite regardless, so a
     * `CREATE EXTENSION` in a migration fails there unless it is declared here.
     */
    pgliteExtensions?: string[]

    /**
     * Loadable SQLite extensions loaded into every SQLite connection the CLI
     * opens: migrations, the shadow database, the dev server and the seed.
     *
     * Defaults to `['sqlite-vec']`, so `CREATE VIRTUAL TABLE ... USING vec0(...)`
     * works with no configuration. `[]` loads nothing. Setting this replaces the
     * default, so list `sqlite-vec` too if you still want it.
     *
     * An entry is either a package that exports `getLoadablePath()` (as
     * sqlite-vec does), resolved from the project and then from the CLI, or a
     * path to the extension's library file, relative to the project.
     *
     * A standalone build ships them inside the artifact, from the build
     * machine, so an entry that cannot be resolved there fails the build.
     *
     * Bun on macOS opens Apple's SQLite, which cannot load extensions, so under
     * bun the CLI uses Homebrew's libsqlite3 (`brew install sqlite`) instead, or
     * the one `PIKKU_SQLITE_LIBRARY` names; a bun standalone build carries that
     * library too. Without one the CLI warns and loads no extensions.
     *
     * Separate from `pgliteExtensions` because a Postgres extension and a SQLite
     * one never share a build, and often not a name.
     */
    sqliteExtensions?: string[]
  }

  cli?: {
    entrypoints?: Record<
      string,
      | string
      | { type: 'local'; path: string }
      | {
          type: 'channel'
          name?: string
          route?: string
          wirePath: string
          path?: string
        }
      | Array<
          | string
          | { type: 'local'; path: string }
          | {
              type: 'channel'
              name?: string
              route?: string
              wirePath: string
              path?: string
            }
        >
    >
  }

  /**
   * The targets a run can point at, by name. Not under `scenarios` — a scenario
   * suite is one thing that runs against an environment, and a virtual user is
   * another, so an environment belongs to neither of them.
   *
   * The virtual user signing key comes from VIRTUAL_USER_SIGNING_KEY or `pikku dev`, never from here.
   */
  environments?: Record<string, PikkuEnvironmentInput>

  scenarios?: {
    /**
     * The mail domain a virtual user's address is built on — `susan@…`.
     *
     * Real and deliverable, not a `.local` dead end: a virtual user that cannot read
     * its own mail cannot finish sign-up, a magic link, an invite or a password
     * reset, which is most of what is worth exercising. Defaults to a domain
     * nobody can own, so an app that never sends mail runs fine and one that
     * does fails at the first send rather than mailing a stranger.
     */
    emailDomain?: string
    /**
     * The package driving `browser` bindings. Anything exporting a
     * `ScenarioBrowserProvider` works — the runner never depends on a
     * particular browser tool. Defaults to `@pikku/playwright`.
     */
    browserDriver?: string
    /**
     * The model a virtual user thinks with — for `virtualUser.converse(...)` and for
     * `pikku virtual-user run`. Its own turns, its approval decisions and its
     * closing verdict. Not the model under test: that one belongs to the agent
     * being conversed with, and the whole point of the exercise is that the two
     * are different. A step can override it per conversation; with neither set,
     * `converse` refuses rather than guessing.
     */
    model?: string
    /**
     * Roll the local database back to its seeded state between scenarios.
     *
     * Enabled, the runner copies every table once from the database the suite
     * is pointed at, then replaces the rows from that copy before every
     * scenario.
     *
     * A feature's `before` hook runs against the seed and its fixtures are then
     * captured too, so each of that feature's scenarios rolls back to the seed
     * *and* the hook's setup — the isolation is per scenario without the hook
     * having to run again or its work being thrown away.
     *
     * Scenarios stop depending on each other's leftovers without the project
     * exposing a reset RPC of its own: nothing here reaches a deployed bundle,
     * and it is refused unless the run targets an `apiUrl` on this machine.
     */
    reset?: {
      enabled: boolean
      /**
       * Tables the rollback leaves alone.
       *
       * Session and account tables belong here: a virtual user signs in once for the
       * whole suite, and rolling its session back to a copy taken before that
       * sign-in logs every virtual user out mid-run.
       */
      keep?: string[]
    }
  }

  /**
   * Per-rule severity for `pikku validate`, keyed by finding id. `'off'`
   * suppresses the rule, `'warn'` downgrades it, `'error'` is the default for
   * the scaffold-duplicates rules (`scaffold-output-outside-scaffold-dir`,
   * `scaffold-addon-declared-twice`, `scaffold-dir-noncanonical`) and the
   * lint rules (`lint-not-installed`, `lint-config-missing`,
   * `lint-rule-missing`, `lint-type-aware-off`, `lint-run-failed`).
   * Each diagnostic of the lint run has the id `lint-<plugin>-<rule>`
   * (`lint-typescript-no-misused-promises`), and `lint-run: 'off'` skips
   * the run entirely.
   */
  validate?: {
    /** Use platform for infrastructure that hosts apps or runs standalone. Hosted app conventions are the default. */
    profile?: 'app' | 'platform'
    rules?: Record<string, 'off' | 'warn' | 'error'>
    lint?: {
      /** How long the type-aware lint run may take. Defaults to 300. */
      timeoutSeconds?: number
    }
  }

  scaffold?: {
    addonDir?: string
    functionDir?: string
    wiringDir?: string
    middlewareDir?: string
    permissionDir?: string
    pikkuDir?: string
    /** Wire the Pikku addon-flow package so pikkuFlow can reference its native transforms like flow:editFields. */
    flow?: boolean | PikkuFlowScaffoldOptions
    rpc?: PikkuScaffoldFeature
    /**
     * A typed `POST /analytics` ingest, validated against the events the app
     * declares with `defineAnalyticsEvents`. Generates the wire and its schemas
     * only — where events go is the `AnalyticsService` on singleton services,
     * which defaults to logging them. An origin lock on the route is generated
     * too (`originLock`, default true); pass `{ "originLock": false }` for an app
     * with native clients, which send no `Origin`.
     */
    analytics?: PikkuScaffoldFeature<PikkuAnalyticsScaffoldOptions>
    /**
     * CORS for the whole API: the `CORS_ORIGINS` variable (comma-separated
     * origins, optional), an `allowedOrigins(variables)` helper that falls back
     * to the localhost dev origins, and a `*` HTTP middleware built per request
     * from it. Read through the `variables` service, never `process.env`, so it
     * works on Workers.
     */
    cors?: PikkuScaffoldFeature<PikkuCorsScaffoldOptions>
    /**
     * A `GET /feature-flags` returning every declared flag resolved for the
     * caller, typed by this app's `FeatureFlagName`. Generated into the app
     * rather than shipped in an addon precisely for that union: an addon never
     * sees the host's, and could only answer `Record<string, boolean>`.
     *
     * The read half only. Switching a flag is an operator action and lives on
     * the `FeatureFlagStore` behind the admin addon.
     */
    featureFlags?: PikkuScaffoldFeature
    /**
     * Runs attention funcs: one timer that refreshes every watched widget, the
     * `getAttention` and `refreshAttention` functions (exposed, needing a
     * session) typed to the declared widget ids, and the
     * `ATTENTION_CHECK_TIMEOUT_MS` and `ATTENTION_REFRESH_CONCURRENCY`
     * variables. Without it nothing is scheduled. Turn it on in the app,
     * whether its attention funcs are its own or come from addons.
     */
    attention?: PikkuScaffoldFeature
    /**
     * The live runs of this process: `GET /otlp/runs/snapshot` and the SSE
     * stream `GET /otlp/runs/stream`, both requiring the `pikku:otlp:runs`
     * scope and answering 404 unless the process started the feed. The scaffold
     * declares the `pikku:otlp:runs` scope itself, so a project that leaves this
     * off gains no scope and no routes. Off by default, because it exposes what
     * the process is doing. `pikku dev` and `pikku serve` start the feed for a
     * project that turns it on, and skip it when telemetry is off
     * (`PIKKU_TELEMETRY` set to `0`, `false` or `off`). The scaffold uses the injected
     * `otlpLive` service. Standalone builds can provide it too.
     */
    otlpRuns?: PikkuScaffoldFeature
    incidents?: PikkuScaffoldFeature<{
      /** Permit public RPC access to scoped incident functions. Off by default. */
      expose?: boolean
      /** Advertise list and get operations to MCP clients. */
      mcp?: boolean
      /** Register separate MCP commands backed by human confirmation records. */
      mcpCommands?: boolean
    }>
    messaging?: PikkuScaffoldFeature<{ mcp?: boolean }>
    /**
     * Wire `@pikku/addon-admin` and the `/workflow-run/:runId/stream` route onto
     * `admin:streamWorkflowRun`. The addon's functions are ordinary scoped RPCs,
     * so this is safe in a deployed stage.
     */
    admin?: PikkuScaffoldFeature
    scenarios?: PikkuScaffoldFeature
    /**
     * Start a virtual user against this application over RPC and read back what
     * it found — the same run `pikku virtual-user run` does from a terminal, kept in
     * a `VirtualUserRunStore`. Requires at least one declared virtual user, since a
     * virtual user runs AS one; codegen fails if there are none.
     */
    virtualUser?: PikkuScaffoldFeature
    agent?: PikkuScaffoldFeature
    workflow?: PikkuScaffoldFeature
    events?: PikkuScaffoldFeature
    meshRpc?: PikkuScaffoldFeature
    /**
     * Generated mock answers for the Studio canvas and other design tools. With it on, and `PIKKU_ENV`
     * unset or naming a local environment, `pikku dev` serves
     * `/mock/<function>` and `/mock/frames/<frame>` and answers a call that carries an `x-pikku-frame` header, and the
     * generated fetch client sends that header from `window.name` in a Vite dev build. Nothing is written into the
     * project and nothing is registered by `pikku serve` or a deployed bundle. On unless set to `false`.
     */
    mock?: PikkuScaffoldFeature
    /**
     * HTTP routes an external dispatcher posts to so a runtime that holds
     * neither a queue consumer nor a clock still runs its queue workers and
     * scheduled tasks. Guarded by `PIKKU_DISPATCH_SECRET`, which must be set
     * for the routes to serve anyone at all.
     */
    remoteJobs?: PikkuScaffoldFeature
    /**
     * The outgoing webhook delivery worker exposes no endpoint of its own and
     * has no output path to override — it is on or off.
     */
    webhook?: boolean
  }

  /**
   * Model aliases, e.g. `{ "cheap": "openai/gpt-5-mini" }`, so a declaration
   * can name a model by what it is for and one edit repoints every use.
   * Optional — a model containing `/` is used as written. A bare name that is
   * not in this table fails codegen.
   */
  models?: Record<string, string>

  tests?: {
    outputDir?: string
  }

  forceRequiredServices?: string[]

  schemasFromTypes?: string[]

  lint?: {
    servicesNotDestructured?: 'off' | 'warn' | 'error'
    wiresNotDestructured?: 'off' | 'warn' | 'error'
    functionDynamicImport?: 'off' | 'warn' | 'error'
    /**
     * Whether `pikku validate` requires the app's lint config to forbid `fs` /
     * `node:fs` / `fs/promises` / `fs-extra` / `graceful-fs` imports
     * (`no-restricted-imports`) and `require`
     * (`typescript/no-require-imports`) at this level. Content belongs behind
     * the `content` service: keyed, project-scoped, with signed reads and
     * writes. A file that needs the disk is exempted in an bunfig.toml `overrides`
     * entry. Defaults to 'error'; set 'off' to opt out.
     */
    enforceContentService?: 'off' | 'warn' | 'error'
    /**
     * Whether `pikku validate` requires the app's lint config to forbid
     * any use of `process.env` (`no-restricted-properties`, which also catches
     * `{ ...process.env }` and `const { env } = process`) at this level. Use
     * the `variables` service for non-secret values and the `secrets` service
     * for secrets. Bootstrap code that needs the environment is exempted in an
     * bunfig.toml `overrides` entry. Defaults to 'error'; set 'off' to opt out.
     */
    enforceVariablesService?: 'off' | 'warn' | 'error'
    /**
     * Whether `pikku validate` requires the app's lint config to forbid starting
     * processes: `child_process` / `node:child_process` / `execa` /
     * `cross-spawn` / `shelljs` imports (`no-restricted-imports`, type-only
     * imports allowed), `require` (`typescript/no-require-imports`) and
     * `Bun.spawn` / `Bun.spawnSync` / `Bun.$` (`no-restricted-properties`) at
     * this level. Processes belong to the Supervisor. Defaults to 'error';
     * set 'off' to opt out.
     */
    enforceSupervisor?: 'off' | 'warn' | 'error'
    /**
     * Whether `pikku validate` requires the app's lint config to forbid reading the
     * command line: `process.argv` / `Bun.argv` / `Deno.args`
     * (`no-restricted-properties`) and `commander` / `yargs` / `minimist` /
     * `parseArgs` from `node:util` (`no-restricted-imports`) at this level.
     * Expose a `pikku` CLI command instead. Defaults to 'error'; set 'off' to
     * opt out.
     */
    enforceCliCommands?: 'off' | 'warn' | 'error'
    /**
     * Whether `pikku validate` requires the app's lint config to reject
     * `executeTakeFirst()` followed by `if (!row) throw ...`, in favour of
     * `executeTakeFirstOrThrow(() => ...)`
     * (`pikku/prefer-execute-take-first-or-throw`, from the
     * `@pikku/cli/lint` plugin) at this level.
     * Defaults to 'error'; set 'off' to opt out.
     */
    enforceThrowingQueries?: 'off' | 'warn' | 'error'
    /**
     * Whether `pikku validate` requires the app's lint config to reject a bare
     * `new Error` thrown from a function, which reaches the caller as a 500
     * (`pikku/no-plain-error`) at this level. Defaults to 'error'; set 'off'
     * to opt out.
     */
    enforceTypedErrors?: 'off' | 'warn' | 'error'
    /**
     * Whether `pikku validate` requires the app's lint config to reject
     * `ForbiddenError` thrown in a function body instead of a `permissions`
     * check (`pikku/no-forbidden-in-function`) at this level. Defaults to
     * 'error'; set 'off' to opt out.
     */
    enforcePermissionGate?: 'off' | 'warn' | 'error'
    /**
     * Whether `pikku validate` requires the app's lint config to reject
     * `if (!session) throw ...` in a `pikkuFunc`, which always has a session
     * (`pikku/no-session-guard`) at this level. Defaults to 'error'; set
     * 'off' to opt out.
     */
    enforceNoSessionGuard?: 'off' | 'warn' | 'error'
    enforceCardState?: 'off' | 'warn' | 'error'
    /** Use const arrows for exported functions and blank lines between adjacent functions and callback steps. Defaults to 'error'. */
    enforceFunctionStyle?: 'off' | 'warn' | 'error'
    /**
     * Whether `pikku validate` requires the app's lint config to reject a control
     * made by hand (`<button>`, `<input>`, `<select>`, `<table>` and the like)
     * instead of taken from the component library (`pikku/no-raw-control`),
     * unless an `own-part: <reason>` comment above it says why, and to reject
     * such a comment that excuses nothing (`pikku/no-idle-own-part`), at this
     * level. Defaults to 'error'; set 'off' to opt out.
     */
    enforceBlocks?: 'off' | 'warn' | 'error'
    /**
     * Whether `pikku validate` requires the app's lint config to reject an element
     * with a `className` or `style` of its own, and a library component whose
     * look is changed through one (`pikku/no-own-look`), unless an
     * `own-part: <reason>` comment above it says why, at this level. Defaults
     * to 'warn'; set 'off' to opt out.
     */
    enforceBlockLook?: 'off' | 'warn' | 'error'
    /**
     * Opt in to the strict lint preset. While true, `pikku validate`
     * requires the app's lint config to enforce it: at `error`
     * `typescript/no-floating-promises`, `no-misused-promises`,
     * `await-thenable`, `only-throw-error`, `eqeqeq`, `no-new-func`,
     * `no-throw-literal`, `prefer-promise-reject-errors`, `ban-ts-comment`,
     * `no-explicit-any`, `consistent-type-imports`, `import/no-cycle` and
     * `unicorn/no-process-exit`; at least `warn` `no-await-in-loop`,
     * `typescript/no-unsafe-type-assertion`, `no-non-null-assertion`,
     * `no-console`, `switch-exhaustiveness-check` and `no-shadow`. Without it
     * validate still requires `no-misused-promises`, `no-floating-promises`,
     * `no-empty`, `ban-ts-comment`, `no-explicit-any` and
     * `unicorn/no-abusive-eslint-disable` at `error`. `pikku enable lint --strict` writes the rules and
     * sets this key. Defaults to false.
     */
    strict?: boolean
    /**
     * Flag a root `start`/`dev` script that boots a server without `pikku dev`
     * or `pikku serve`, since a hand-rolled entrypoint constructs its own
     * services and never runs the `pikkuServerLifecycle` hooks. Defaults to
     * 'warn'; set 'off' to keep a custom entrypoint. Unlike the rules above
     * this one is evaluated by `pikku validate`, not by codegen.
     */
    customServerBootstrap?: 'off' | 'warn' | 'error'
    /**
     * Flag app code importing `@pikku/core`. The generated `#pikku` alias is
     * the app surface and is typed against this project; the core subpath
     * carries the untyped copy of the same name. `@pikku/core/services` is
     * exempt — the service implementations bootstrap picks are a choice, not a
     * wiring. Defaults to 'error'. Like `customServerBootstrap`, evaluated by
     * `pikku validate` rather than by codegen.
     */
    coreImport?: 'off' | 'warn' | 'error'
    /**
     * Flag `setTimeout` and `setInterval` (also as `globalThis.`/`window.`
     * calls, and any `node:timers` or `timers/promises` import) in app source
     * as PKU731. A serverless function stops after
     * the event that woke it, so a timer never fires or keeps state alive
     * across requests. It reads the files the inspector reads (`ignoreFiles`
     * applies); tests and `.tsx` are skipped. Defaults to 'error'; set 'off' for
     * a Node-only app. Evaluated by `pikku validate`, not by codegen.
     */
    timers?: 'off' | 'warn' | 'error'
  }

  /**
   * Escape hatches, refused unless named here. Each trades something the
   * tooling can inspect for something only a person can read, so the project
   * decides once rather than each author at the call site.
   *
   * Unset means unavailable: using one is a build error naming the flag that
   * would permit it. Opting in is not a suppression — the diagnostics around
   * these still fire.
   */
  allow?: {
    /**
     * Permits `permissionsInBody: true` on a function config, the declaration
     * that a function gates its callers in its own body.
     */
    permissionsInBody?: boolean
  }

  addonMetaJsonFile?: string

  globalHTTPPrefix?: string

  binary?: {
    entrypoint: string
    output: string
    targets?: string[]
  }

  /**
   * Deploy defaults for every backend and frontend. A backend or frontend
   * overrides `provider` and `target` in its own `deploy`.
   */
  deploy?: {
    /** Provider name to package, for providers beyond the built-in four. */
    providers?: Record<string, string>
    /** Where every backend and frontend deploys unless it says otherwise. */
    provider?: string
    /**
     * How a unit is deployed, and the target a function with no explicit
     * `deploy` flag counts as. Defaults to 'serverless'. Not the same as
     * `backends.<name>.filter.target`, which selects functions.
     */
    target?: 'serverless' | 'server'
    serverlessIncompatible?: string[]
    /**
     * Rename identifiers when minifying worker bundles. Defaults to true.
     * Set it to false to make a deployed worker's runtime errors name
     * something the project can search for.
     */
    mangleIdentifiers?: boolean
    /**
     * Keep each lazily imported module (`await import('./x.js')`) in its own
     * file, so a server only holds in memory the code it has used. Defaults to
     * false, which bundles everything into one `bundle.js`. The extra files are
     * named `bundle.chunk-*.js` and must be shipped beside `bundle.js`. Only
     * the standalone provider splits; the others keep one file.
     */
    splitting?: boolean
    /**
     * Which bundler builds the deployment units. 'auto' (the default) and
     * 'bun' use Bun.build. Pin it to 'esbuild' where a
     * Bun.build output misbehaves at runtime.
     */
    bundler?: 'auto' | 'bun' | 'esbuild'
  }

  /** Branches `pikku release` moves; defaults staging → main via release/next on origin. */
  release?: {
    trunk?: string
    production?: string
    branch?: string
    remote?: string
  }

  /**
   * The servers this project builds, by name. Each is a filtered, tree-shaken
   * build of the one functions package: its `filter` decides which functions
   * it carries, so two backends may carry the same function. Optional: a
   * project declares backends, frontends or both; one declaring neither is
   * refused unless it is an addon.
   */
  backends?: Record<string, PikkuBackendInput>
}

/**
 * One backend as an environment reaches it. `url` may be omitted for a backend
 * with `backends.<name>.dev.port`: the loader derives http://localhost:<port>.
 * The auth paths belong here because they are the backend's, not the stage's.
 */
export type PikkuEnvironmentBackendInput = {
  url?: string
  signInPath?: string
  sessionPath?: string
  rpcPath?: string
}

/** An `environments.<name>` entry as written in pikku.config.json. */
export type PikkuEnvironmentInput = {
  /** Required when the project declares backends. */
  backends?: Record<string, string | PikkuEnvironmentBackendInput>
  frontends?: Record<string, string>
  /** Real consequences: only an `accountable` virtual user may run against it. */
  production?: boolean
}

/** An `environments.<name>` entry after the loader has resolved every URL. */
export type PikkuEnvironment = {
  backends: Record<
    string,
    {
      url: string
      signInPath?: string
      sessionPath?: string
      rpcPath?: string
    }
  >
  frontends: Record<string, string>
  production?: boolean
}

export type PikkuDeployGrouping = {
  strategy?: 'function' | 'single'
  rules?: Array<{
    /** Deployment unit name. Must be unique across rules. */
    unit: string
    /** Matches a function carrying any one of these tags. */
    tags?: string[]
    /** Matches an addon namespace, placing all its exposed functions here. */
    addon?: string
    /** Glob patterns matched against a function's wired HTTP routes. */
    routes?: string[]
  }>
}

export type PikkuBackendInput = {
  /** Which functions and wirings this backend carries; empty carries all. */
  filter?: InspectorFilters
  deploy?: {
    target?: 'serverless' | 'server'
    provider?: string
    /**
     * How many deployment units this backend's functions collapse into.
     *
     * `strategy` decides what happens to a function no rule matches:
     * 'function' (the default) gives it its own unit, 'single' puts it in
     * one shared unit. `rules` are evaluated in order, first match wins —
     * under 'function' a rule merges functions together, under 'single' it
     * carves them out.
     *
     * A rule's predicates are ANDed; `tags` is ORed across its own list.
     * Functions whose deploy target differs cannot share a unit.
     */
    grouping?: PikkuDeployGrouping
    /**
     * Files a standalone binary carries, by name. Each path, relative to the
     * project root, is embedded by `bun build --compile` and handed to the
     * running app as `PIKKU_EMBEDDED_<NAME>` (upper-cased, `-` as `_`).
     */
    embed?: Record<string, string>
  }
  /**
   * The content buckets this backend may use, and the routes it serves them
   * on. Each backend is its own server on its own port, so the route prefixes
   * are per backend. A backend with no `content` has no content access. Each
   * bucket must be declared in the root `content.buckets`. The directory and
   * size limit are the root's: see `PikkuCLIInput.content`.
   */
  content?: {
    /** Buckets this backend may use. Becomes its `ContentBucket` type in `.pikku/backends/<name>/content-buckets.gen.ts`. */
    buckets: string[]
    /** Route uploads arrive on. Defaults to `/upload`. */
    uploadUrlPrefix?: string
    /** Route files are read from. Defaults to `/assets`. */
    assetUrlPrefix?: string
  }
  dev?: {
    /** Required when the project declares two or more backends. */
    port?: number
  }
  /**
   * Pack this backend's `remote/` SDK as `<package>-<backend>-<version>.sdk.tgz`
   * beside package.json, the artifact the registry takes. Opt-in; refused when
   * the backend has no `remote: true` functions. Default false.
   */
  publish?: boolean
}

/**
 * The client files `pikku all` writes for a backend into
 * `.pikku/sdk/<backend>/exposed/`. Set by the loader, never by a person.
 */
export type PikkuClientSdkFiles = {
  fetchFile?: string
  websocketFile?: string
  rpcWiringsFile?: string
  reactQueryFile?: string
  realtimeFile?: string
  queueWiringsFile?: string
  scopesFile?: string
  productFile?: string
}

/**
 * Everything the loader resolves on top of `PikkuCLIInput`: generated-file
 * paths, CLI flags that leak into the config object, and derived values.
 */
export type PikkuCLIConfig = Omit<
  PikkuCLIInput,
  'environments' | 'frontends' | 'runtimeDir'
> &
  PikkuCLICoreOutputFiles & {
    /** The runtime directory, absolute: PIKKU_RUNTIME_DIR, else the config's runtimeDir, else <rootDir>/.pikku-runtime. */
    runtimeDir: string
    environments?: Record<string, PikkuEnvironment>
    clientFiles?: PikkuClientSdkFiles
    filters: InspectorFilters
    configDir: string
    /** The pikku.config.json this config was read from, as it was found or passed with `--config`. */
    configPath: string
    /**
     * The directories whose source is inspected, relative to `rootDir`: the
     * project's own directory and its main package, minus dependencies, build output, its generated
     * tree and any directory holding its own pikku.config.json.
     */
    sourceDirs: string[]
    /**
     * The addon packages the workspace holds, ordered so each comes after the
     * workspace addons it depends on. Empty when it holds none.
     */
    addonPackages: Array<{
      entry: string
      dir: string
      name: string
    }>
    /** The package marked `main`. Undefined when the project is its own main. */
    mainPackage?: { entry: string; dir: string; name: string }
    addonName?: string
    stateOutput?: string
    stateInput?: string
    /** Which inspector analyses the project. `native` (default) or `typescript`; overridden by `--inspector` / `PIKKU_INSPECTOR`. */
    inspector?: 'go' | 'rs'
    /** Run the data-classification security lint (`pikku all --security`). */
    security?: boolean
    /** Run `tsc --noEmit` after codegen (`--tsc`); `tscSummary` prints a compact render (`--tsc-summary`). */
    tsc?: boolean
    tscSummary?: boolean
    /** Emit a structural diff of generated meta as `PIKKU_DIFF <json>` (`--diff`). */
    diff?: boolean
    configFile?: string
    /** Path to pikku.config.json, from the global `--config` / `-c` flag. */
    config?: string
    /** The backend named by `--backend`; narrows `pikku all` to that one. */
    backend?: string

    /** Paths made absolute and defaults filled in by `getPikkuCLIConfig`. */
    frontends?: Record<string, PikkuFrontend>

    userSessionType?: string
    singletonServicesFactoryType?: string
    wireServicesFactoryType?: string
  }
