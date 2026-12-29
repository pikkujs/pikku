import { pikkuSchemas } from './functions/wirings/functions/schemas.js'
import { pikkuFetch } from './functions/runtimes/fetch/index.js'
import { pikkuWebSocketTyped } from './functions/runtimes/websocket/pikku-command-websocket-typed.js'
import { pikkuRPCClient } from './functions/wirings/rpc/pikku-command-rpc-client.js'
import { pikkuProduct } from './functions/wirings/product/pikku-command-product.js'
import { pikkuReactQuery } from './functions/wirings/rpc/pikku-command-react-query.js'
import { pikkuTanStackStart } from './functions/runtimes/tanstack-start/pikku-command-tanstack-start.js'
import { pikkuQueueService } from './functions/wirings/queue/pikku-command-queue-service.js'
import { pikkuOpenAPI } from './functions/wirings/http/pikku-command-openapi.js'
import { pikkuNext } from './functions/runtimes/nextjs/pikku-command-nextjs.js'
import { pikkuCLICommand, wireCLI } from '../.pikku/cli/pikku-cli-types.gen.js'
import { wireAddon } from '../.pikku/addon/index.js'
import { refCLI } from '../.pikku/function/index.js'
import { all } from './functions/commands/all.js'
import { bootstrap } from './functions/commands/bootstrap.js'
import { pikkuDist } from './functions/commands/dist.js'
import { watch } from './functions/commands/watch.js'
import { login, logout, whoami } from './functions/commands/login.js'
import { dev } from './functions/commands/dev.js'
import { devStatus } from './functions/commands/dev-status.js'
import { serve } from './functions/commands/serve.js'
import { dbMigrate } from './functions/commands/db-migrate.js'
import { dbGenerate } from './functions/commands/db-generate.js'
import { dbUpdate } from './functions/commands/db-update.js'
import { dbCodegen } from './functions/commands/db-codegen.js'
import {
  webhooksSetup,
  webhooksStatus,
  webhooksTeardown,
} from './functions/commands/webhooks.js'
import { dbCheck } from './functions/commands/db-check.js'
import { dbBaseline } from './functions/commands/db-baseline.js'
import { dbExport } from './functions/commands/db-export.js'
import { dbReset } from './functions/commands/db-reset.js'
import { dbSeed } from './functions/commands/db-seed.js'
import { dbAudit } from './functions/commands/db-audit.js'
import { scopesAudit } from './functions/commands/scopes-audit.js'
import { scopesPrune } from './functions/commands/scopes-prune.js'
import { rolesAudit } from './functions/commands/roles-audit.js'
import { rolesPrune } from './functions/commands/roles-prune.js'
import { pikkuAudit } from './functions/commands/audit.js'
import { pikkuCi } from './functions/commands/ci.js'
import { renderSemver } from './functions/commands/semver-render.js'
import {
  pikkuReleaseDiff,
  pikkuReleaseInit,
  pikkuReleasePrepare,
  pikkuReleaseSnapshot,
} from './functions/commands/release.js'
import {
  renderReleaseInit,
  renderReleasePrepare,
} from './functions/commands/release-render.js'
import { validate, renderValidate } from './functions/commands/validate.js'
import { check, renderCheck } from './functions/commands/check.js'
import {
  examplesAdd,
  examplesList,
  examplesShow,
  renderExamplesAdd,
  renderExamplesList,
  renderExamplesShow,
} from './functions/commands/examples.js'
import {
  i18nAdd,
  i18nCheck,
  i18nDefault,
  i18nKey,
  i18nList,
  i18nMove,
  i18nUsage,
  renderI18nMove,
  renderI18nUsage,
  i18nUnused,
  i18nSync,
  renderI18nAdd,
  renderI18nCheck,
  renderI18nDefault,
  renderI18nKey,
  renderI18nList,
  renderI18nUnused,
  renderI18nSync,
} from './functions/commands/i18n.js'
import {
  mocksCheck,
  renderMocksCheck,
} from './functions/commands/mocks-check.js'
import { mocksAdd, renderMocksAdd } from './functions/commands/mocks-add.js'
import { mocksDiff, renderMocksDiff } from './functions/commands/mocks-diff.js'
import { mocksSync, renderMocksSync } from './functions/commands/mocks-sync.js'
import {
  knowledgeValidate,
  renderKnowledgeValidate,
} from './functions/commands/knowledge-validate.js'
import {
  knowledgeIndex,
  renderKnowledgeIndex,
} from './functions/commands/knowledge-index.js'
import {
  knowledgeGaps,
  renderKnowledgeGaps,
} from './functions/commands/knowledge-gaps.js'
import {
  knowledgePlanDefer,
  knowledgePlanProgress,
  knowledgePlanSchema,
  knowledgePlanSet,
  knowledgePlanShow,
  renderKnowledgePlanDefer,
  renderKnowledgePlanProgress,
  renderKnowledgePlanSchema,
  renderKnowledgePlanSet,
  renderKnowledgePlanShow,
} from './functions/commands/knowledge-plan.js'
import {
  scenarioRun,
  scenarioList,
  scenarioGuide,
} from './functions/commands/scenario.js'
import {
  virtualUserList,
  virtualUserRun,
} from './functions/commands/virtual-user.js'
import { virtualUserSync } from './functions/commands/virtual-user-sync.js'
import { virtualUserRpc } from './functions/commands/virtual-user-rpc.js'
import {
  renderScenarioCoverage,
  scenarioCoverage,
} from './functions/commands/scenario-coverage.js'
import {
  scenarioMutate,
  renderScenarioMutate,
} from './functions/commands/scenario-mutate.js'
import { pikkuVersionsInit } from './functions/commands/versions-init.js'
import { pikkuThemeApply, pikkuThemeList } from './functions/commands/theme.js'
import {
  pagesList,
  pagesScreenshot,
  pagesCompare,
  pagesCapture,
  renderPagesCapture,
  renderPagesCompare,
  renderPagesList,
  renderPagesScreenshot,
} from './functions/commands/pages.js'
import { pikkuVersionsCheck } from './functions/commands/versions-check.js'
import { pikkuVersionsUpdate } from './functions/commands/versions-update.js'
import { pikkuUpdate } from './functions/commands/update.js'
import { renderUpdate } from './functions/commands/update-render.js'
import { pikkuNewFunction } from './functions/commands/new-function.js'
import { pikkuNewWiring } from './functions/commands/new-wiring.js'
import { pikkuNewMiddleware } from './functions/commands/new-middleware.js'
import { pikkuNewPermission } from './functions/commands/new-permission.js'
import { pikkuNewAddon } from './functions/commands/new-addon.js'
import {
  pikkuAddonsAdd,
  pikkuAddonsRemove,
} from './functions/commands/addons.js'
import { pikkuBackendNew } from './functions/commands/backend-new.js'
import { enableAuth } from './functions/commands/enable-auth.js'
import { pikkuAppNew, renderAppNew } from './functions/commands/app-new.js'
import {
  appBuild,
  appList,
  appNativeAdd,
  appNativeCheck,
  appNativeInit,
  appNativeUpgrade,
} from './functions/commands/app.js'
import {
  renderAppList,
  renderAppNativeCheck,
  renderAppNativeWrite,
} from './functions/app/render.js'
import { pikkuImportN8n } from './functions/commands/import-n8n.js'
import { doc, renderDoc } from './functions/commands/doc.js'
import {
  pikkuAddonsSearch,
  renderAddonsSearch,
} from './functions/commands/addons-search.js'
import {
  pikkuInfoFunctions,
  pikkuInfoTags,
  pikkuInfoMiddleware,
  pikkuInfoPermissions,
} from './functions/commands/info.js'
import {
  enableAnalytics,
  enableRpc,
  enableScenarios,
  enableAgent,
  enableWorkflow,
  enableEvents,
  enableMeshRpc,
  enableRemoteJobs,
  enableWebhook,
} from './functions/commands/enable.js'
import {
  enableLint,
  renderEnableLint,
} from './functions/commands/enable-lint.js'
import { pikkuRealtime } from './functions/wirings/realtime/pikku-command-realtime.js'
import { binary } from './functions/commands/binary.js'
import { lint, renderLint } from './functions/commands/lint.js'
import { deployPlan } from './functions/commands/deploy-plan.js'
import { deployApply } from './functions/commands/deploy-apply.js'
import { deployInfo } from './functions/commands/deploy-info.js'
import {
  pikkuSkillsInstall,
  pikkuSkillsList,
} from './functions/commands/skills.js'
import {
  pikkuMetaFunctionsGet,
  pikkuMetaFunctionsList,
  pikkuMetaSchemasGet,
  pikkuMetaSchemasList,
  pikkuMetaMiddlewareGet,
  pikkuMetaMiddlewareList,
  pikkuMetaPermissionsGet,
  pikkuMetaPermissionsList,
  pikkuMetaWiresList,
  pikkuMetaWiresHttp,
  pikkuMetaWiresScheduler,
  pikkuMetaWiresQueue,
  pikkuMetaWiresChannel,
  pikkuMetaWiresTrigger,
  pikkuMetaWiresType,
  pikkuMetaWorkflowsGet,
  pikkuMetaWorkflowsList,
  pikkuMetaContext,
  pikkuMetaClients,
  pikkuMetaDb,
  pikkuMetaGrep,
  pikkuMetaScreens,
  pikkuMetaServices,
  pikkuMetaApply,
} from './functions/commands/meta.js'
import { pikkuGraph } from './functions/commands/graph.js'
import { defaultCLIRenderer } from './services.js'

wireAddon({ name: 'changes', package: '@pikku/addon-changes-cli' })
wireAddon({
  name: 'cloudCli',
  package: '@pikku/addon-cloud-cli',
  uses: { cloud: 'cloudApi' },
})

wireCLI({
  program: 'pikku',
  description:
    'Pikku CLI - Code generation tool for type-safe backend development',
  render: defaultCLIRenderer,
  options: {
    config: {
      description: 'Path to pikku.config.json file',
      short: 'c',
    },
    logLevel: {
      description: 'Set log level',
      default: 'info' as const,
      short: 'l',
    },
    output: {
      description: 'Output format (json emits NDJSON)',
      choices: ['text', 'json'] as const,
      default: 'text' as const,
    },
    json: {
      description: 'Alias for --output json',
      default: false,
      short: 'j',
    },
    security: {
      description:
        'Run the data-classification security lint (scans function return types for Private/Pii/Secret leaks). Off by default — it forces expensive return-type inference on every function. Combine with --fail-on-error to gate a build/CI.',
      default: false,
    },
    failOnError: {
      description:
        'Fail the build on error-severity diagnostics (e.g. data-classification leaks). Default: only critical diagnostics fail.',
      default: false,
    },
    failOnWarn: {
      description:
        'Fail the build on warn-severity diagnostics (implies --fail-on-error).',
      default: false,
    },
    failOnCritical: {
      description:
        'Fail the build on critical diagnostics. Always on; accepted for symmetry with --fail-on-error/--fail-on-warn.',
      default: true,
    },
    strictMeta: {
      description:
        "Fail the build when an AI agent's tool has no description, when a pikkuPermission never uses its data (PKU586), when a wireMessaging's platform has no `messaging` setup in any definePlugin (PKU372), when a wireTrigger no source fires (PKU374), when a wired trigger has no `description` (PKU376), when a webhook source has no `triggerSources` entry (PKU377), or when a trigger setup's `keys` step names a secret that is neither declared nor the source's credential (PKU378); each of the setup and trigger checks is a warning otherwise. Without a description the model is offered the tool under its own name, so these are quality gates rather than correctness ones — hence off by default. A 'title' does not satisfy it.",
      default: false,
    },
    tsc: {
      description:
        "After codegen, run a real tsc --noEmit over the project's tsconfig and fail on type errors. Prints full diagnostics with code frames. Off by default.",
      default: false,
    },
    tscSummary: {
      description:
        'Like --tsc but prints a compact one-line-per-error summary (no code frames, node_modules filtered, capped) — cheap for AI agents / CI. Fails on type errors.',
      default: false,
    },
    userSessionType: {
      description:
        'Specify which UserSession type to use (when multiple exist)',
    },
    singletonServicesFactoryType: {
      description: 'Specify which singleton services factory to use',
    },
    wireServicesFactoryType: {
      description: 'Specify which wire services factory to use',
    },
    inspector: {
      description:
        'Which inspector analyses the project: go (pikku-inspect, the reference) or rs (pikku-inspect-rs). Overrides PIKKU_INSPECTOR and the "inspector" key of pikku.config.json.',
    },
    stateOutput: {
      description: 'Save inspector state to JSON file for reuse',
    },
    stateInput: {
      description: 'Load inspector state from JSON file (skips inspection)',
    },
    outDir: {
      description: 'Override output directory (default: .pikku)',
      short: 'o',
    },
  },
  commands: {
    ...refCLI('cloudCli:reportCommands'),
    doc: pikkuCLICommand({
      func: doc,
      render: renderDoc,
      description:
        'Print the API surface of the pikku installed here — the doors, what they export, and how each export is called',
      parameters: '[topics...]',
      options: {
        ai: {
          description:
            'Name the skill that teaches each door, for an agent deciding whether it needs to load one',
          default: false,
        },
        addon: {
          description:
            'Describe the addon surface instead of the application one',
          default: false,
        },
      },
    }),
    all: pikkuCLICommand({
      func: all,
      description: 'Generate all Pikku files (types, schemas, wirings, etc.)',
      isDefault: true,
      options: {
        diff: {
          description:
            'On success, emit a structural diff of the generated .pikku meta (what this run added/removed/changed) as a PIKKU_DIFF <json> line on stdout. Only emitted on exit 0.',
          default: false,
        },
        backend: {
          description:
            'Build only this backend (a key of "backends" in pikku.config.json) after the shared pass. Default: every declared backend',
          type: 'string',
        },
        names: {
          description:
            'Internal: function names a per-unit deploy codegen run keeps. Filtering is declared in backends.<name>.filter',
          type: 'string[]',
        },
        workflowMeta: {
          description:
            "Internal: keep these workflows' meta without their registration, for a deploy unit that only starts them (comma-separated)",
          type: 'string[]',
        },
        forceRelativeImports: {
          description:
            'Emit relative imports even when packageMappings would apply (used by per-unit deploy codegen)',
          default: false,
        },
        lazyAddons: {
          description:
            "Register wired addons' functions and schemas from an exported loadAddons() instead of at startup (used by per-unit deploy codegen)",
          default: false,
        },
      },
    }),
    bootstrap: pikkuCLICommand({
      func: bootstrap,
      description: 'Generate only type files (setup phase only)',
    }),
    dist: pikkuCLICommand({
      func: pikkuDist,
      description:
        "Copy the generated files tsc cannot emit — the .gen.json meta, and hand-authored .d.ts — into the build output. Run it after tsc, as a package's build script",
      options: {
        distDir: {
          description:
            "Where to copy to. Defaults to the tsconfig's compilerOptions.outDir",
          type: 'string',
        },
      },
    }),
    ci: pikkuCLICommand({
      func: pikkuCi,
      description:
        'Run the whole path from a commit to a deployable build, non-interactively: codegen, validate, audit, tests and app builds. With -p, in a throwaway worktree, producing a deploy plan.',
      options: {
        provider: {
          description:
            'Build for this deploy provider, in a throwaway git worktree. No default: without it, pikku ci runs in place and plans nothing',
          short: 'p',
        },
        deploy: {
          description: 'Apply the output of this run. Needs -p',
          default: false,
        },
        skipTests: {
          description:
            'Run without a "test" script, which is otherwise an error',
          default: false,
        },
        keepWorktree: {
          description: 'Leave the worktree in place after the run',
          default: false,
        },
        worktreeDir: {
          description:
            'Create the worktree under this directory instead of the system temp directory',
        },
        auditBaseline: {
          description:
            'A previous audit.json to compare against. Defaults to .deploy/audit.json, which a passing pikku ci -p writes',
        },
        migrationsApplied: {
          description:
            'With --deploy on Cloudflare, confirm the migrations in this build are already applied',
          default: false,
        },
        secretsSet: {
          description:
            'With --deploy on Cloudflare, confirm the secrets this build needs are set in Cloudflare',
          default: false,
        },
        skipDeployChecks: {
          description:
            'Skip the Pikku Studio hosting conventions in the validate stage',
          default: false,
        },
        allowDestructive: {
          description:
            'Let db migrate apply migrations marked -- pikku:destructive. Off unless the run is in a worktree with its own SQLite or embedded database; say so here for any other database you are sure is disposable',
          default: false,
        },
        platformServices: {
          description:
            "Set by a host: a platform services module (package or path) whose createPlatformServices runs over the services the build provides, and whose serverLifecycle runs around the app's. Repeat it to stack modules: they run in the order given. Refused by a provider that names its own modules",
          type: 'string[]',
        },
        providerModules: {
          description:
            'Set by a host: <provider>=<package or path>, a deploy provider laid over deploy.providers for this run, so a provider the project does not install can be used without editing its files. A path is read from the project root. Repeat it for several providers',
          type: 'string[]',
        },
      },
    }),
    audit: pikkuCLICommand({
      func: pikkuAudit,
      description:
        'Audit dependencies for security advisories (always) and available updates (--outdated); writes .pikku/audit.json',
      options: {
        outdated: {
          description: 'Also report available dependency updates',
          default: false,
        },
        failOn: {
          description:
            'Exit non-zero on an advisory at this severity or worse (critical, high, moderate, low, info), or when no report could be made',
        },
        baseline: {
          description:
            'A previous audit.json: advisories it lists do not fail --fail-on',
        },
      },
    }),
    update: pikkuCLICommand({
      func: pikkuUpdate,
      render: renderUpdate,
      description:
        'Report which @pikku/* dependencies can be updated, and the peers those updates need. Reports only until --update is passed',
      options: {
        codemods: {
          description:
            'Rewrite your source for breaking changes the update brings (an import that moved). --no-codemods skips them; without --update they only report',
          default: true,
        },
        update: {
          description:
            'Write the new ranges into every package.json covered by the run, and the codemods into your source. Without it, update only reports',
          default: false,
        },
        updatePeers: {
          description:
            "Also write the ranges unsatisfied peers require (e.g. bumping 'ai' for @pikku/ai-vercel). Implies --update, and can cross a major version of a third-party package",
          default: false,
        },
        install: {
          description:
            'After writing, run an install with the package manager the lockfile names. --no-install leaves node_modules alone',
          default: true,
        },
        tag: {
          description: "Dist-tag to update to (default: 'latest')",
          default: 'latest',
        },
        registry: {
          description:
            'Registry to read versions from (default: npm_config_registry, else https://registry.npmjs.org)',
        },
      },
    }),
    release: {
      description:
        'Version and changelog releases from the API surface, for trunk to ship to production',
      subcommands: {
        diff: pikkuCLICommand({
          func: pikkuReleaseDiff,
          render: renderSemver,
          description:
            "Compare this build's surface against the last release and report the semver it owes; writes .pikku/changes.gen.json",
          options: {
            against: {
              description:
                'Baseline to compare against instead of pikku.surface.json: a .pikku directory, a snapshot file, or a snapshot URL',
            },
            out: {
              description:
                'Where to write the changes (defaults to .pikku/changes.gen.json)',
            },
            failOn: {
              description:
                'Exit non-zero when the verdict is at or above this level: major, minor or patch',
            },
          },
        }),
        snapshot: pikkuCLICommand({
          func: pikkuReleaseSnapshot,
          render: renderSemver,
          description:
            "Write this build's surface snapshot, the baseline a later diff compares against",
          options: {
            out: {
              description:
                'Where to write the snapshot (defaults to stdout, after the CLI banner)',
            },
          },
        }),
        init: pikkuCLICommand({
          func: pikkuReleaseInit,
          render: renderReleaseInit,
          description:
            'Write pikku.surface.json and CHANGELOG.md, the baseline the first release is measured against',
          options: {
            force: {
              description: 'Overwrite an existing pikku.surface.json',
              default: false,
            },
          },
        }),
        prepare: pikkuCLICommand({
          func: pikkuReleasePrepare,
          render: renderReleasePrepare,
          description:
            'Bump package.json and write the changelog and snapshot for the next release; commits and pushes nothing',
          options: {
            dryRun: {
              description: 'Work out the release without writing anything',
              default: false,
            },
            goLive: {
              description: 'Release 1.0.0: the app is live and 0.x is over',
              default: false,
            },
            local: {
              description:
                'Release from the current branch, counting from the last release committed on it; no remote is needed',
              default: false,
            },
            since: {
              description:
                'With --local: count from this commit instead, for when what was prepared after it never shipped',
            },
          },
        }),
      },
    },
    watch: pikkuCLICommand({
      func: watch,
      description:
        'Watch for file changes, regenerate, type-check, and keep .pikku/status.json current for `pikku check`',
      options: {
        hmr: {
          description: 'Enable hot module reload for registered functions',
          default: false,
        },
      },
    }),
    check: pikkuCLICommand({
      func: check,
      render: renderCheck,
      description:
        "Report whether the project builds and type-checks: asks the running watcher, or does a full run if there isn't one",
      options: {
        timeout: {
          description:
            'Seconds to wait before failing and naming the stuck stage',
          default: '120',
        },
      },
    }),
    dev: pikkuCLICommand({
      func: dev,
      description: 'Start a local development server with all services wired',
      subcommands: {
        status: pikkuCLICommand({
          func: devStatus,
          description:
            'Report whether pikku dev is running, its address, and whether its last codegen pass failed',
        }),
      },
      options: {
        port: {
          description:
            "Port for the dev server. Defaults to the port in the local environment's apiUrl, else 3000",
          short: 'p',
        },
        host: {
          description:
            'Address to listen on. Defaults to 127.0.0.1; use 0.0.0.0 to be reachable from other machines or containers',
          type: 'string',
        },
        watch: {
          description: 'Watch for file changes and regenerate',
          default: true,
        },
        hmr: {
          description: 'Enable hot module reload',
          default: true,
        },
        coverage: {
          description:
            'Collect coverage in-process; snapshot/reset via the scenario coverage RPCs',
          default: false,
        },
        test: {
          description:
            'Test mode: record service calls for scenario assertions and set PIKKU_TEST_RUN for isTestRun()',
          default: false,
        },
        model: {
          description:
            'Repoint model aliases for this run, e.g. \'cheap:openai/gpt-5-nano,tool:anthropic/claude-haiku-4-5\'. Overrides the "models" table in pikku.config.json without editing it',
        },
        frontends: {
          description:
            'Run every frontend that sets "dev.command" beside the API; --no-frontends runs the API alone',
          default: true,
        },
        frontend: {
          description:
            'Run only these frontends (comma separated names from "frontends" in pikku.config.json)',
        },
        backend: {
          description:
            'Run only this backend (a key of "backends" in pikku.config.json), serving its filtered tree on its dev.port. Default: every declared backend, each as its own process',
          type: 'string',
        },
        serveOnly: {
          description:
            'Internal: serve the named backend without running codegen or watching; the parent pikku dev does both and signals reloads',
          default: false,
        },
        platformServices: {
          description:
            "Set by a host: a platform services module (package or path) whose createPlatformServices replaces local services before the app builds its own, and whose serverLifecycle runs around the app's. Repeat it to stack modules: they run in the order given",
          type: 'string[]',
        },
      },
    }),
    serve: pikkuCLICommand({
      func: serve,
      description:
        'Start a server using the bundled bun or node runner (no watch, no codegen)',
      options: {
        port: {
          description: 'Port for the server',
          default: '3000',
          short: 'p',
        },
        host: {
          description:
            'Address to listen on. Defaults to 127.0.0.1; use 0.0.0.0 to be reachable from other machines or containers',
          type: 'string',
        },
        backend: {
          description:
            'Which backend (a key of "backends" in pikku.config.json) this server is. Sets the content settings it uses; optional when one backend is declared',
          type: 'string',
        },
        platformServices: {
          description:
            "Set by a host: a platform services module (package or path) whose createPlatformServices replaces local services before the app builds its own, and whose serverLifecycle runs around the app's. Repeat it to stack modules: they run in the order given",
          type: 'string[]',
        },
        model: {
          description:
            'Repoint model aliases for this run, e.g. \'cheap:openai/gpt-5-nano,tool:anthropic/claude-haiku-4-5\'. Overrides the "models" table in pikku.config.json without editing it',
        },
      },
    }),
    login: pikkuCLICommand({
      func: login,
      description:
        'Authenticate the CLI against a pikku server (device-authorization flow)',
      options: {
        url: {
          description: 'Server base URL (default: http://localhost:3000)',
          short: 'u',
        },
        clientId: {
          description: 'Client identifier sent to the device flow',
          default: 'pikku-cli',
        },
        scope: {
          description: 'Optional space-separated scopes to request',
        },
        authPath: {
          description: "better-auth base path (default: '/auth')",
        },
        open: {
          description: 'Open the verification URL in a browser',
          default: true,
        },
      },
    }),
    logout: pikkuCLICommand({
      func: logout,
      description: 'Remove a stored CLI session',
      options: {
        url: {
          description: 'Server base URL to log out of (default: current)',
          short: 'u',
        },
      },
    }),
    whoami: pikkuCLICommand({
      func: whoami,
      description: 'Show the current CLI session',
      options: {
        url: {
          description: 'Server base URL to inspect (default: current)',
          short: 'u',
        },
      },
    }),
    schemas: pikkuCLICommand({
      func: pikkuSchemas,
      description: 'Generate JSON schemas for function input/output types',
    }),
    webhooks: {
      description: 'Register webhook sources with their providers',
      subcommands: {
        status: pikkuCLICommand({
          func: webhooksStatus,
          description:
            'Check each webhook source at its provider, printing one JSON line per source: ok, missing or drifted',
          options: {
            url: {
              description:
                'Where this deployment serves its routes, e.g. https://shop.example.com/api',
            },
            labelPrefix: {
              description:
                'Identifies this app and stage at the provider, e.g. shop:main',
            },
            previous: {
              description:
                'A JSON file of what the last setup returned as state, by source name',
            },
          },
        }),
        setup: pikkuCLICommand({
          func: webhooksSetup,
          description:
            'Create or update each webhook source at its provider where its check is not ok, printing one JSON line per source',
          options: {
            url: {
              description:
                'Where this deployment serves its routes, e.g. https://shop.example.com/api',
            },
            labelPrefix: {
              description:
                'Identifies this app and stage at the provider, e.g. shop:main',
            },
            previous: {
              description:
                'A JSON file of what the last setup returned as state, by source name',
            },
          },
        }),
        teardown: pikkuCLICommand({
          func: webhooksTeardown,
          description:
            'Remove each webhook source from its provider, printing one JSON line per source',
          options: {
            url: {
              description:
                'Where this deployment serves its routes, e.g. https://shop.example.com/api',
            },
            labelPrefix: {
              description:
                'Identifies this app and stage at the provider, e.g. shop:main',
            },
            previous: {
              description:
                'A JSON file of what the last setup returned as state, by source name',
            },
          },
        }),
      },
    },
    db: {
      description: 'Local development database commands',
      subcommands: {
        migrate: pikkuCLICommand({
          func: dbMigrate,
          description:
            'Apply pending SQL migrations and regenerate db/schema.gen.ts',
          options: {
            localOnly: {
              description: 'Refuse any database that is not on this machine',
              default: false,
            },
            allowDestructive: {
              description:
                'Apply migrations marked `-- pikku:destructive` (a migration that drops or rewrites data). Refused without it',
              default: false,
            },
            allowDestructiveInside: {
              description:
                'As --allowDestructive, but only when the database is a SQLite file or embedded database inside this directory. `pikku ci` passes its worktree',
            },
          },
        }),
        generate: pikkuCLICommand({
          func: dbGenerate,
          description:
            'Write the SQL migrations for everything that declares tables: db/tables.ts, Better Auth, the Pikku runtime and addons. A DROP COLUMN or DROP TABLE is written only once approved (asked on a terminal, or --allowDestructive); a column declared with renamedFrom is renamed and keeps its rows; a changed column type or constraint is refused',
          options: {
            allowDestructive: {
              description:
                'Write the drops db/tables.ts asks for without asking, each marked `-- pikku:destructive` so `db migrate` still stops on it',
              default: false,
            },
          },
        }),
        update: pikkuCLICommand({
          func: dbUpdate,
          description:
            'Compare everything that declares tables with the configured database itself and apply what is missing to it, in one transaction. Reads and writes no migration files, for a project that commits none. A change that loses data is applied only once approved; a refusal leaves the database as it was',
          options: {
            localOnly: {
              description: 'Refuse any database that is not on this machine',
              default: false,
            },
            allowDestructive: {
              description:
                'Apply changes that lose data (a dropped column or table) without asking',
              default: false,
            },
          },
        }),
        check: pikkuCLICommand({
          func: dbCheck,
          description:
            'Report how the configured database differs from the schema its migrations define',
        }),
        baseline: pikkuCLICommand({
          func: dbBaseline,
          description:
            'Record pending migrations as applied, for a database that already has what they describe',
        }),
        codegen: pikkuCLICommand({
          func: dbCodegen,
          description:
            'Regenerate db/schema.gen.ts and db/zod.gen.ts from the migration files, without connecting to a database',
        }),
        export: pikkuCLICommand({
          func: dbExport,
          description:
            "Publish this package's schema so projects consuming it as an addon can create its tables",
        }),
        reset: pikkuCLICommand({
          func: dbReset,
          description:
            'Wipe and recreate the dev database: migrate, then apply db/<engine>-dev-seed.sql. Dev only — it refuses to run in production',
          options: {
            noSeed: {
              description:
                'Stop after migrating, leaving the database empty. For working on an empty-state or onboarding flow the test data would hide',
              default: false,
            },
          },
        }),
        seed: pikkuCLICommand({
          func: dbSeed,
          description:
            'Apply db/<engine>-dev-seed.sql to the current database. Only an empty database is seeded; use pikku db reset to start again. With --from <folder> it writes the records in <table>.json files instead, skipping slugs that already exist. Dev only — it refuses to run in production',
          options: {
            from: {
              description:
                'A folder of <table>.json files, each an array of records with a unique slug; a field set to { "ref": "<table>", "slug": "<slug>" } takes that record\'s id',
              type: 'string',
            },
            tables: {
              description:
                'With --from: the tables the folder may write, comma separated. A file for any other table is refused',
              type: 'string',
            },
          },
        }),
        audit: pikkuCLICommand({
          func: dbAudit,
          description:
            'Report column classifications from the manifest and flag columns with no anonymize strategy',
        }),
      },
    },
    scopes: {
      description: 'Inspect and maintain declared authorization scopes',
      subcommands: {
        audit: pikkuCLICommand({
          func: scopesAudit,
          description:
            'Report scopes in the database that are no longer declared in code, and the roles holding them',
        }),
        prune: pikkuCLICommand({
          func: scopesPrune,
          description:
            'Remove scopes that are no longer declared in code, cascading them out of every role',
          options: {
            yes: {
              description:
                'Actually delete. Without it, prune only reports the blast radius',
              short: 'y',
              default: false,
            },
          },
        }),
      },
    },
    roles: {
      description:
        'Inspect and maintain the roles declared with defineSystemRole',
      subcommands: {
        audit: pikkuCLICommand({
          func: rolesAudit,
          description:
            'Report system roles in the database that are no longer declared in code, and how many people hold them',
        }),
        prune: pikkuCLICommand({
          func: rolesPrune,
          description:
            'Remove system roles that are no longer declared in code, cascading them out of every user grant',
          options: {
            yes: {
              description:
                'Actually delete. Without it, prune only reports the blast radius',
              short: 'y',
              default: false,
            },
          },
        }),
      },
    },
    examples: {
      description:
        'Worked examples of the things that are easy to get wrong and hard to discover — read one, or write it into this project already named for your own entity',
      subcommands: {
        list: pikkuCLICommand({
          func: examplesList,
          render: renderExamplesList,
          description: 'List every example, with what each one is for',
          options: {
            group: {
              description:
                'Only the examples whose name starts with this, e.g. `scenario`',
              short: 'g',
            },
          },
        }),
        show: pikkuCLICommand({
          func: examplesShow,
          render: renderExamplesShow,
          description:
            'Print one example, renamed onto your own entity, with everything the recipe says about itself',
          options: {
            name: {
              description: 'Which example',
              short: 'n',
            },
            entity: {
              description:
                "The domain symbol to rewrite the example's own onto",
              short: 'e',
            },
          },
        }),
        add: pikkuCLICommand({
          func: examplesAdd,
          render: renderExamplesAdd,
          description:
            'Write one example into this project, or say what is in the way and write nothing',
          options: {
            name: {
              description: 'Which example',
              short: 'n',
            },
            entity: {
              description: "The domain symbol to rename the example's own onto",
              short: 'e',
            },
            app: {
              description:
                'Which frontend a screen belongs to, for a project with more than one',
              short: 'a',
            },
          },
        }),
      },
    },
    i18n: {
      description:
        "Manage the frontends' Paraglide message catalogs: locales, missing keys and the locale each app opens in",
      subcommands: {
        list: pikkuCLICommand({
          func: i18nList,
          render: renderI18nList,
          description:
            "Report each frontend's catalogs, locales and untranslated counts; exits 1 if a key is held by two catalogs",
        }),
        add: pikkuCLICommand({
          func: i18nAdd,
          render: renderI18nAdd,
          description:
            'Add a locale seeded from the base locale, every value marked to translate',
          parameters: '<locale>',
          options: {
            app: {
              description: 'The frontend, when there is more than one',
              type: 'string',
            },
            catalog: {
              description:
                'Only this catalog folder (e.g. packages/ui/messages); default is every catalog',
              type: 'string',
            },
          },
        }),
        sync: pikkuCLICommand({
          func: i18nSync,
          render: renderI18nSync,
          description:
            'Add base keys a locale is missing and report keys only it has',
          options: {
            app: { description: 'Only this frontend', type: 'string' },
            catalog: {
              description:
                'Only this catalog folder (e.g. packages/ui/messages); default is every catalog',
              type: 'string',
            },
          },
        }),
        key: pikkuCLICommand({
          func: i18nKey,
          render: renderI18nKey,
          description:
            'Add one message in every locale: pikku i18n key account__title en="Your account" de="Dein Konto". The base locale is required; the rest are marked to translate',
          parameters: '<name> <texts...>',
          options: {
            app: {
              description: 'The frontend, when there is more than one',
              type: 'string',
            },
            catalog: {
              description:
                'The catalog folder to write to (e.g. packages/ui/messages); required when the app has several',
              type: 'string',
            },
            update: {
              description:
                'Change a key that already exists, in the catalog that holds it',
              type: 'boolean',
            },
          },
        }),
        check: pikkuCLICommand({
          func: i18nCheck,
          render: renderI18nCheck,
          description:
            'Read-only gate: exits 1 on keys held by two catalogs, mismatched {placeholders} or stale keys; untranslated values only with --strict',
          options: {
            app: { description: 'Only this frontend', type: 'string' },
            catalog: {
              description: 'Only this catalog folder',
              type: 'string',
            },
            strict: {
              description: 'Also fail on values still marked to translate',
              type: 'boolean',
            },
          },
        }),
        unused: pikkuCLICommand({
          func: i18nUnused,
          render: renderI18nUnused,
          description:
            'List catalog keys no source file in the workspace uses (m.key, m["key"]); exits 1 if the namespace is read by computed access',
          options: {
            app: { description: 'Only this frontend', type: 'string' },
            catalog: {
              description: 'Only this catalog folder',
              type: 'string',
            },
            fix: {
              description:
                'Delete the unused keys from every locale of their catalog; needs a clean git tree for those files',
              type: 'boolean',
            },
            force: {
              description: 'With --fix, go ahead when git is not available',
              type: 'boolean',
            },
          },
        }),
        move: pikkuCLICommand({
          func: i18nMove,
          render: renderI18nMove,
          description:
            'Move keys to another catalog of the app, in every locale, all or nothing: pikku i18n move account__title card__body --to packages/ui/messages. Add --json for the list of moved keys',
          parameters: '<keys...>',
          options: {
            to: {
              description:
                'The catalog folder to move the keys to (e.g. packages/ui/messages)',
              type: 'string',
            },
            app: {
              description: 'The frontend, when there is more than one',
              type: 'string',
            },
          },
        }),
        usage: pikkuCLICommand({
          func: i18nUsage,
          render: renderI18nUsage,
          description:
            'Read-only: for each key, the source files that use it; --by-package lists the workspace packages (apps/*, packages/*) instead',
          options: {
            app: { description: 'Only this frontend', type: 'string' },
            catalog: {
              description: 'Only this catalog folder',
              type: 'string',
            },
            byPackage: {
              description: 'List workspace packages instead of files',
              type: 'boolean',
            },
          },
        }),
        default: pikkuCLICommand({
          func: i18nDefault,
          render: renderI18nDefault,
          description:
            'Set the locale a frontend opens in for a first-time visitor',
          parameters: '<locale>',
          options: {
            app: {
              description: 'The frontend, when there is more than one',
              type: 'string',
            },
          },
        }),
      },
    },
    mocks: {
      description:
        'Mock data for RPCs, kept in .mocks/ and checked against the functions it stands in for',
      subcommands: {
        add: pikkuCLICommand({
          func: mocksAdd,
          render: renderMocksAdd,
          parameters: '<rpc>',
          description:
            'Add a mock for an RPC in one step. Checks the RPC is a function of the project, writes .mocks/<rpc with : as .>/<state>.json ({ label, description, state, default, status, data }), keeps exactly one default (the first mock is the default; --default moves it), checks the body against the function output, and with --flag declares the feature flag in the project flags file. Prints the stub hook to use. Never overwrites a mock without --force. The body is required unless the mock is an error mock, or an empty mock of a function that returns a list.',
          options: {
            state: {
              description: 'healthy (default), empty, error or slow',
              type: 'string',
            },
            name: {
              description:
                'Mock name, the file name without .json (default: the state); use it for a second mock of the same state',
              type: 'string',
            },
            label: {
              description: 'Label shown in the mock picker',
              type: 'string',
            },
            description: {
              description: 'What the mock stands for',
              type: 'string',
            },
            default: {
              description:
                'Make this the mock the screen opens with, clearing the previous default',
              default: false,
            },
            status: {
              description: 'HTTP status of an error mock (default 500)',
              type: 'number',
            },
            flag: {
              description:
                'Feature flag the stub hook publishes behind; added to the flags file when it is not declared yet',
              type: 'string',
            },
            body: {
              description: 'The response, as JSON text',
              type: 'string',
            },
            from: {
              description: 'Read the response from a JSON file',
              type: 'string',
            },
            force: {
              description: 'Overwrite a mock that already exists',
              default: false,
            },
          },
        }),
        diff: pikkuCLICommand({
          func: mocksDiff,
          render: renderMocksDiff,
          description:
            'Report RPCs that are mocked but have no function, and mocks whose shape no longer matches their function or the lock. Statuses: ok; added (no function yet); changed (differs from the function, or edited since the last sync); invalid (a broken file or a mock the function rejects); removed (no function and nothing calls it). removed and unused only warn; the rest exit 1. A missing lock is only a note.',
          options: {
            all: {
              description: 'Also list functions that have no mock',
              default: false,
            },
            src: {
              description:
                'Frontend source directories, comma separated (default: every file git tracks or does not ignore); used to find unused mocks',
              type: 'string',
            },
          },
        }),
        sync: pikkuCLICommand({
          func: mocksSync,
          render: renderMocksSync,
          description:
            'Write .mocks/mocks.lock.json: the shape of every mock and of the function behind it. Refuses while any mock is invalid. After this, pikku mocks diff reports a mock edited since as changed.',
        }),
        check: pikkuCLICommand({
          func: mocksCheck,
          render: renderMocksCheck,
          description:
            'Fail when a stub hook has no featureFlag, an undeclared flag or a mock that already fits its function, or a plain hook calls an RPC with no function; warn about unused mocks and flags',
          options: {
            src: {
              description:
                'Frontend source directories, comma separated (default: every file git tracks or does not ignore)',
              type: 'string',
            },
            strict: {
              description: 'Also fail on unused and dead mocks',
              default: false,
            },
          },
        }),
      },
    },
    knowledge: {
      description:
        'Inspect and maintain the knowledge base — what this app is, in the language its users use',
      subcommands: {
        validate: pikkuCLICommand({
          func: knowledgeValidate,
          render: renderKnowledgeValidate,
          description:
            'Check the knowledge base against the app-project profile, including every resource: reference',
        }),
        index: pikkuCLICommand({
          func: knowledgeIndex,
          render: renderKnowledgeIndex,
          description:
            'Refresh every index.md so each section lists the notes actually in it',
          options: {
            check: {
              description:
                'Report stale indexes without writing anything, for use as a CI gate',
              default: false,
            },
          },
        }),
        gaps: pikkuCLICommand({
          func: knowledgeGaps,
          render: renderKnowledgeGaps,
          description:
            'List the notes no change builds yet, leaving out any already filed as a change',
        }),
        plan: {
          description:
            "Read and write a changeset's technical plan — the shape of the work, checked before it is built rather than after",
          subcommands: {
            schema: pikkuCLICommand({
              func: knowledgePlanSchema,
              render: renderKnowledgePlanSchema,
              description:
                'Print the plan schema, so a plan is written against what is enforced rather than guessed at',
            }),
            show: pikkuCLICommand({
              func: knowledgePlanShow,
              render: renderKnowledgePlanShow,
              description: "Print a changeset's plan",
              parameters: '<changeset>',
              options: {
                forBuild: {
                  description:
                    'Render it as the ordered list of work a build follows, rather than as stored',
                  default: false,
                },
              },
            }),
            progress: pikkuCLICommand({
              func: knowledgePlanProgress,
              render: renderKnowledgePlanProgress,
              description:
                'Say what the changeset still owes its plan, read from the generated meta rather than from what was claimed',
              parameters: '<changeset>',
            }),
            set: pikkuCLICommand({
              func: knowledgePlanSet,
              render: renderKnowledgePlanSet,
              description:
                'Validate a plan and write it, or write nothing and say what is wrong',
              parameters: '<changeset> <file>',
            }),
            defer: pikkuCLICommand({
              func: knowledgePlanDefer,
              render: renderKnowledgePlanDefer,
              description:
                'Move one first-pass item to the next pass, with the reason on the record',
              parameters: '<changeset> <item>',
              options: {
                reason: {
                  description: 'Why this item cannot land in the first pass',
                  short: 'r',
                },
              },
            }),
          },
        },
      },
    },
    changes: {
      description:
        "The project's todo list: read what is open, file what was decided, claim a batch, ask what you need to know, tick items off, and route what runs next. Kept in the checkout",
      subcommands: { ...refCLI('changes:changesCommands') },
    },
    lint: pikkuCLICommand({
      func: lint,
      render: renderLint,
      description:
        'Check that bun lint is set up with the rules Pikku requires, then run it. Exits non-zero on any error',
    }),
    validate: pikkuCLICommand({
      func: validate,
      render: renderValidate,
      description:
        'Run every check that applies to this project — app structure, deploy readiness, type-checks, correctness checks, and the published file set of any addon it contains. Exits non-zero on any error',
      options: {
        explain: {
          description:
            'Run no checks: list what is made by hand instead of with the component library, and the reason given for each',
          default: false,
        },
        codegen: {
          description: 'Run codegen first and report what it finds',
          default: false,
        },
        strict: {
          description:
            'Release mode: asI18nStub calls, English written outside JSX, project-layout findings and unfetched Git LFS pointers are errors, not warnings, and with --codegen, codegen runs with --strict-meta',
          default: false,
        },
        skipTypecheck: {
          description:
            'Skip every type-check and the type-aware lint (structural checks only)',
          default: false,
        },
        skipFrontends: {
          description: 'Skip the frontend type-checks',
          default: false,
        },
        skipDeployChecks: {
          description:
            'Skip the deploy-readiness checks (hosting conventions: bun-only package manager, themes, migrations layout, frontends)',
          default: false,
        },
        migrationsBase: {
          description:
            'Git ref whose migrations are frozen: a migration file on it may not be modified, deleted or renamed (default origin/main, or $PIKKU_MIGRATIONS_BASE)',
        },
      },
    }),
    scenario: {
      description: 'Run and inspect scenarios (pikkuScenario)',
      subcommands: {
        run: pikkuCLICommand({
          func: scenarioRun,
          description:
            'Run scenarios against a configured environment (environments in pikku.config.json). Virtual users sign in with a statement signed by the key `pikku dev` created, or by VIRTUAL_USER_SIGNING_KEY for a deployed stage.',
          parameters: '<environment>',
          options: {
            flows: {
              description: 'Comma-separated flow names to run (default: all)',
              short: 'f',
            },
            features: {
              description:
                'Comma-separated feature names to run (pikkuFeature exports) — the feature is the run unit, so its hooks run once around the group',
            },
            tags: {
              description: 'Comma-separated tags — run flows matching any',
              short: 't',
            },
            excludeTags: {
              description:
                'Comma-separated tags to hold back — flows matching any are not run, unless named directly with --flows',
            },
            coverage: {
              description:
                'Reset/snapshot server coverage per scenario (target must run with --coverage); writes coverage/scenario-coverage.json',
              default: false,
            },
            run: {
              description:
                "Which surface every virtual user drives the system through: 'browser' (as a human), 'cli' (over the websocket), or 'default' (server-side, the fast path)",
              default: 'default',
            },
            strict: {
              description:
                'Every step must run on --run: an action may not fall back to its default binding, and a `then` may not be witnessed anywhere else. No effect on --run default',
              default: false,
            },
            spawn: {
              description:
                "Start `pikku dev` on the environment's apiUrl for the run and stop it afterwards. Without it, the environment must already be serving",
              default: false,
            },
            keepAlive: {
              description:
                'With --spawn, leave the server running after the run (dev loop)',
              default: false,
            },
            trace: {
              description:
                'Keep every stack frame on a failure. Without it, only the project’s own frames are shown',
              default: false,
            },
            screenshots: {
              description:
                'Write the screenshots scenarios ask for to disk, under .pikku/scenario-runs/<run>/<scenario>. Without it `browser.screenshot()` still returns the bytes and nothing is written',
              default: false,
            },
            video: {
              description:
                'Which scenarios keep their recording: "failed" (the default), "all", or "off" to record nothing. Recording is decided when a window opens, before the outcome is known, so keeping only failures still records every scenario and discards the passes',
              choices: ['off', 'failed', 'all'],
              default: 'failed',
            },
            backend: {
              description:
                "Which of the environment's backends to sign in to and call. Optional when it has only one",
              type: 'string',
            },
            apiUrl: {
              description:
                "Override the selected backend's url for this run — for a target that only exists at run time, such as a freshly deployed sandbox",
            },
            appUrl: {
              description:
                "Override the environment's frontend url for this run (the frontend browser steps navigate against). One url for everybody, or `<app>=<url>` pairs for a product whose virtual users sign into different apps — comma-separated, and a bare url is the fallback",
            },
            runId: {
              description:
                'The id to record this run under in .pikku/scenario-runs, instead of a fresh one — so whoever started the run can follow it. Must not already exist',
            },
            platformServices: {
              description:
                'With --spawn, run the spawned `pikku dev` with this platform services module (package or path), as `pikku dev --platform-services` does: its createPlatformServices replaces local services before the app builds its own. Repeat it to stack modules, in the order given. A project whose core services live in a pikkuPlatformServices module needs it, or the server falls back to the defaults',
              type: 'string[]',
            },
          },
        }),
        list: pikkuCLICommand({
          func: scenarioList,
          description: 'List scenarios with names and descriptions',
        }),
        coverage: pikkuCLICommand({
          func: scenarioCoverage,
          description:
            'What the suite exercises: lines no scenario reaches (from the last `scenario run --coverage`), mutations no scenario drives, and pages no scenario opens',
          render: renderScenarioCoverage,
          options: {
            routes: {
              description:
                'Comma-separated app routes, to list the ones no scenario opens',
            },
          },
        }),
        mutate: pikkuCLICommand({
          func: scenarioMutate,
          description:
            'Mutation-test the suite: generate mutants of the source files with StrykerJS, run each through codegen, tsc and the named scenarios against its own spawned server, and report the survivors (a mutant no scenario fails on)',
          parameters: '<environment>',
          render: renderScenarioMutate,
          options: {
            files: {
              description:
                'Comma-separated globs of the source files to mutate, relative to the project root (e.g. packages/functions/src/**/*.function.ts)',
              short: 'm',
            },
            flows: {
              description:
                'Comma-separated scenario names that must catch the mutants',
              short: 'f',
            },
            apiUrl: {
              description:
                "Override the environment's api url for the runs, e.g. to use a free port",
            },
            perFile: {
              description:
                'Mutants to try per file, taken across mutator types',
              default: 12,
            },
            maxMutants: {
              description: 'Stop after this many mutants in total',
            },
            minScore: {
              description:
                'Fail (exit 1) when killed / (killed + survived) is below this percentage',
            },
            minMutants: {
              description:
                'With --min-score, fail too when fewer mutants than this reached a verdict',
              default: 1,
            },
            exclude: {
              description: 'Comma-separated Stryker mutators to leave out',
              default: 'StringLiteral,ArrayDeclaration',
            },
            timeout: {
              description: 'Minutes allowed for each stage of one mutant',
              default: 10,
            },
            list: {
              description:
                'List the mutants a run would try, without running any',
              default: false,
            },
          },
        }),
        guide: pikkuCLICommand({
          func: scenarioGuide,
          description:
            "Write the user guide the suite already contains: each page's editorial prose merged with the steps and screenshots the latest run recorded. Markdown only — no HTML, no asset URLs, no model.",
          options: {
            docs: {
              description:
                'Where the editorial sources live, relative to the project. A `<!-- pikku:guide feature=<id> -->` marker pair in a `<section>/<slug>.md` is both the citation and the place the block is written',
              default: 'docs',
            },
            output: {
              description:
                'Where the merged markdown is written (default: <outDir>/guide)',
              short: 'o',
            },
            runId: {
              description:
                'Build from this run rather than the most recent one',
            },
            allowUndocumented: {
              description:
                'Report features no page documents instead of failing on them',
              default: false,
            },
            artifactBase: {
              description:
                "Prefix every figure with this instead of the path from the page to the run's artifacts — for a host that serves them at a fixed address. Route-relative (`/docs/_media/`) keeps the output portable; an origin pins it to one host",
            },
          },
        }),
      },
    },
    ui: {
      description:
        "Design the app's screens: themes, brand assets and page screenshots",
      subcommands: {
        theme: {
          description: "The app's themes, in packages/theme",
          subcommands: {
            list: pikkuCLICommand({
              func: pikkuThemeList,
              description:
                'List the themes, the active one, and the presets and structures a theme can start from',
            }),
            apply: pikkuCLICommand({
              func: pikkuThemeApply,
              description:
                'Write a theme from a preset with any colours, fonts, structure, page and ink over it, and make it active',
              options: {
                preset: {
                  description:
                    'Preset id to start from (see `pikku ui theme list`)',
                },
                structure: {
                  description:
                    'Structure id for depth: shadows, radius, density',
                },
                primary: { description: 'Primary colour, as hex' },
                secondary: { description: 'Secondary colour, as hex' },
                accent: { description: 'Accent colour, as hex' },
                fontHeading: {
                  description: 'Heading font, a Google Fonts family',
                },
                fontBody: { description: 'Body font, a Google Fonts family' },
                mode: {
                  description:
                    'light (default) or dark. With dark, --page and --ink are the dark ground and the text on it, and card, muted, border, input and every foreground are derived for that ground (written to :root and .dark, color-scheme: dark)',
                  choices: ['light', 'dark'] as const,
                  default: 'light' as const,
                },
                page: {
                  description:
                    'Page colour, as hex: the light-mode page, or the dark ground with --mode dark',
                },
                ink: {
                  description:
                    'Text colour, as hex: the light-mode text, or the text on the dark ground with --mode dark',
                },
              },
            }),
          },
        },
        pages: {
          description:
            "The frontends' pages, read from their TanStack Router route files",
          subcommands: {
            list: pikkuCLICommand({
              func: pagesList,
              render: renderPagesList,
              description:
                'List every page: app, route path, route file and params',
              options: {
                app: {
                  description:
                    'Only this frontend, by its directory (e.g. apps/app)',
                  type: 'string',
                },
              },
            }),
            screenshot: pikkuCLICommand({
              func: pagesScreenshot,
              render: renderPagesScreenshot,
              description:
                "Photograph one frontend's pages on a running server, signed out or as a virtual user",
              options: {
                baseUrl: {
                  description:
                    'Where the frontend is served, e.g. http://localhost:7104',
                  type: 'string',
                },
                app: {
                  description: 'The frontend, when there is more than one',
                  type: 'string',
                },
                out: {
                  description:
                    'Directory for the PNGs. Defaults to <outDir>/pages/screenshots/<app>',
                  type: 'string',
                },
                params: {
                  description:
                    'Values for route params, as name=value,name=value. $lang and $locale default to en',
                  type: 'string',
                },
                as: {
                  description:
                    'Sign in as this virtual user first, the way scenario virtual users do',
                  type: 'string',
                },
                environment: {
                  description:
                    'Environment in pikku.config.json whose backend --as signs in against. Defaults to local',
                  type: 'string',
                },
                backend: {
                  description:
                    "Which of the environment's backends --as signs in to. Optional when it has only one",
                  type: 'string',
                },
                viewport: {
                  description: 'Capture the viewport only, not the whole page',
                  type: 'boolean',
                },
              },
            }),
            capture: pikkuCLICommand({
              func: pagesCapture,
              render: renderPagesCapture,
              description:
                'Capture the original site of a clone into artifacts/references/<site>: every page at 1440, 390 and 1920 px (screenshot, layout, style), its text, colours, fonts and pictures, and the pictures downloaded. Run it once before building a clone; pages compare and pikku changes done read it',
              parameters: '<url>',
              options: {
                out: {
                  description:
                    'Reference folder. Defaults to artifacts/references/<host of the url> in the workspace',
                  type: 'string',
                },
                viewports: {
                  description: 'Widths, as 1440,390,1920 (the default)',
                  type: 'string',
                },
                page: {
                  description:
                    'Only these pages, as paths or addresses: /,/about. Defaults to every page of the sitemap and its links',
                  type: 'string',
                },
                jobs: {
                  description: 'Pages captured at once. Defaults to 4',
                  type: 'number',
                },
                tiles: {
                  description:
                    'Also cut each screenshot into small/<page>-<width>-<n>.jpg tiles to look at (needs ImageMagick). Defaults to true',
                  type: 'boolean',
                },
              },
            }),
            compare: pikkuCLICommand({
              func: pagesCompare,
              render: renderPagesCompare,
              description:
                "Compare one frontend's pages with reference screenshots at each width: a diff image, the changed-pixel share, page heights and section differences per page, worst first",
              options: {
                reference: {
                  description:
                    'Folder of reference screenshots named <id>-<width>.jpg or .png (a pikku-site-clone capture, e.g. artifacts/references/<site>)',
                  type: 'string',
                },
                baseUrl: {
                  description:
                    'Where the frontend is served, e.g. http://localhost:7104. Defaults to its dev server from pikku.config.json (frontends.<name>.dev): used if it answers, otherwise started for the compare and stopped after. The API is not started; run pikku dev first to compare pages with their data',
                  type: 'string',
                },
                app: {
                  description: 'The frontend, when there is more than one',
                  type: 'string',
                },
                out: {
                  description:
                    'Directory for the diff images and report.json. Defaults to artifacts/compare/<app> in the workspace',
                  type: 'string',
                },
                widths: {
                  description:
                    'Widths to compare, as 1440,390. Defaults to the widths in the reference file names',
                  type: 'string',
                },
                page: {
                  description: 'Only these reference ids, as index,about',
                  type: 'string',
                },
                map: {
                  description:
                    'JSON file mapping a reference id to our route path, { "about-us": "/about" }. Defaults to map.json in the reference folder; otherwise index is / and <id> is /<id>',
                  type: 'string',
                },
                threshold: {
                  description:
                    'Exit non-zero when a page changes more than this percent of its pixels, or is missing',
                  type: 'number',
                },
                params: {
                  description:
                    'Values for route params in mapped paths, as name=value,name=value',
                  type: 'string',
                },
                as: {
                  description:
                    'Sign in as this virtual user first, the way scenario virtual users do',
                  type: 'string',
                },
                environment: {
                  description:
                    'Environment in pikku.config.json whose backend --as signs in against. Defaults to local',
                  type: 'string',
                },
                backend: {
                  description:
                    "Which of the environment's backends --as signs in to. Optional when it has only one",
                  type: 'string',
                },
              },
            }),
          },
        },
      },
    },
    addons: {
      description:
        'Addons this app uses — published packages, or generated from an OpenAPI spec',
      subcommands: {
        search: pikkuCLICommand({
          func: pikkuAddonsSearch,
          render: renderAddonsSearch,
          description:
            'Search the addon registry for what you want to connect to (a vendor name, or what you want to do) and say whether the project already has one: the verdict is wired, installed, exact, several or none',
          parameters: '[terms...]',
          options: {
            openapi: {
              description:
                'Also search the OpenAPI catalogue: every API that has a spec, with its auth and pricing on each row',
              default: false,
            },
            authless: {
              description:
                'Also search the OpenAPI catalogue, keeping only APIs that need no key and are not paid',
              default: false,
            },
            registry: {
              description:
                'Registry to search (default: the registry in pikku.config.json, else https://api.appi.studio)',
            },
          },
        }),
        add: pikkuCLICommand({
          func: pikkuAddonsAdd,
          description:
            'Add an addon to this app: a published name (@pikku/addon-stripe, or just stripe) is installed and wired; an OpenAPI spec path or URL, or the name of one in the registry catalogue (amazonaws.com:applicationcostprofiler), is generated into packages/, wired and built. With no argument it uses specs/api-spec.yaml|yml|json. Prints the secrets, variables and credentials to fill in',
          parameters: '[nameOrSpec]',
          options: {
            auth: {
              description:
                'For a spec: user (each user connects their own account), shared (one key behind every user) or none (public API). Required for a path or URL; a registry name defaults to what its catalogue entry records',
            },
            name: {
              description:
                'The name to wire it under. A published addon defaults to its package name, and needs one to be wired a second time; a spec defaults to the registry name, else its title',
            },
            registry: {
              description:
                'Registry to look a catalogue name up in (default: the registry in pikku.config.json, else https://api.appi.studio)',
            },
            openapiHeader: {
              description:
                'For a spec URL: header sent when fetching it, as "Name: value" (repeatable)',
            },
            tags: {
              description: 'For a spec: keep only operations with these tags',
            },
            include: {
              description:
                'For a spec: keep only operations matching these globs (operationId, /path or "METHOD /path")',
            },
            exclude: {
              description:
                'For a spec: drop operations matching these globs (operationId, /path or "METHOD /path")',
            },
            dependencies: {
              description:
                'Also install the addons this addon needs. Without it, a missing one is an error',
            },
            dryRun: {
              description:
                'Show what would be installed and which secrets it needs, then undo it',
            },
            yes: {
              description:
                'Allow add-ons to use the add-ons they need without asking first',
              short: 'y',
              default: false,
            },
            build: {
              description: 'For a spec: install and build the generated addon',
              default: true,
            },
          },
        }),
        remove: pikkuCLICommand({
          func: pikkuAddonsRemove,
          description:
            'Remove an addon from this app: deletes the file that wires it, removes the package with the same package manager, and runs pikku all. Your data is kept: no tables are dropped and saved keys are not deleted. Refuses an addon that is not wired, or that another addon uses',
          parameters: '<name>',
        }),
      },
    },
    'virtual-user': {
      description:
        'The people this app is for, and running one against a real stage',
      subcommands: {
        run: pikkuCLICommand({
          func: virtualUserRun,
          description:
            'Sign in as a declared virtual user and work the API in character against a configured environment. Not a test runner: it asserts nothing and reports what came back that should not have. It signs in with the key `pikku dev` created, or VIRTUAL_USER_SIGNING_KEY for a deployed stage.',
          parameters: '<environment> <virtualUserId>',
          options: {
            disposition: {
              description:
                'How they behave: realistic (default), careless, newcomer, stale, auditor, adversarial',
              short: 'd',
            },
            goals: {
              description:
                "Comma-separated goals in your own words, run alongside the virtual user's own and the ones derived from scenarios",
            },
            steps: {
              description: 'Model turns before it stops (default 40)',
            },
            mutations: {
              description: 'Non-read calls before it stops',
            },
            duration: {
              description: "Wall clock before it stops, e.g. '30m'",
            },
            seed: {
              description:
                'Replay a previous run — the same seed schedules the same run',
            },
            model: {
              description:
                'Model they think with. Defaults to scenarios.model in pikku.config.json',
            },
            skipRoleCheck: {
              description:
                'Start without verifying the declared roles against the stage. For a target whose auth reports roles somewhere pikku cannot read — findings from an unverified run may be seed drift rather than product bugs',
            },
            backend: {
              description:
                "Which of the environment's backends to sign in to and call. Optional when it has only one",
              type: 'string',
            },
            apiUrl: {
              description:
                "Override the selected backend's url for this run — for a target that only exists at run time, such as a freshly deployed sandbox",
            },
            out: {
              description:
                'Write the whole run — every step, response and finding — as JSON to this path',
            },
          },
        }),
        sync: pikkuCLICommand({
          func: virtualUserSync,
          description:
            "Report which virtual users an environment will provision, with which roles, and why any of them were skipped. The provisioning itself happens in the deployment — pass the generated virtual users to provisionVirtualUsers from '@pikku/better-auth' — because the CLI has no connection to a deployed environment's database.",
          parameters: '<environment>',
        }),
        list: pikkuCLICommand({
          func: virtualUserList,
          description:
            'List the declared virtual users — who each one is, what they may do, and what they are trying to get done',
        }),
        rpc: pikkuCLICommand({
          func: virtualUserRpc,
          description:
            'Call one RPC on a running server signed in as a virtual user, and say why when it fails: not declared, a stale dev server, a failed sign-in, or a virtual user that is not permitted',
          parameters: '<rpc>',
          options: {
            as: {
              description: 'The virtual user to sign in as',
              type: 'string',
            },
            data: {
              description: 'The RPC\'s input as JSON, e.g. \'{"id":"1"}\'',
              type: 'string',
            },
            environment: {
              description:
                'Environment in pikku.config.json to call. Defaults to local',
              type: 'string',
            },
            backend: {
              description:
                "Which of the environment's backends to sign in to and call. Optional when it has only one",
              type: 'string',
            },
            apiUrl: {
              description: "Override the environment's apiUrl",
              type: 'string',
            },
          },
        }),
      },
    },
    cloud: {
      description:
        'Pikku Studio Cloud commands (login, link, deploy, domains, secrets, logs, …)',
      subcommands: { ...refCLI('cloudCli:cloudCommands') },
    },
    fetch: pikkuCLICommand({
      func: pikkuFetch,
      description: 'Generate type-safe HTTP fetch client',
    }),
    websocket: pikkuCLICommand({
      func: pikkuWebSocketTyped,
      description: 'Generate type-safe WebSocket client',
    }),
    rpc: pikkuCLICommand({
      func: pikkuRPCClient,
      description: 'Generate RPC client wrappers',
    }),
    'react-query': pikkuCLICommand({
      func: pikkuReactQuery,
      description: 'Generate React Query hooks from RPC map',
    }),
    product: pikkuCLICommand({
      func: pikkuProduct,
      description:
        'Generate the typed useAnalytics and useFlag hooks from declared events and flags',
    }),
    'tanstack-start': pikkuCLICommand({
      func: pikkuTanStackStart,
      description: 'Generate the TanStack Start server-function shim (makeApi)',
    }),
    realtime: pikkuCLICommand({
      func: pikkuRealtime,
      description:
        'Generate the typed realtime client (PikkuRealtime websocket + SSE helper)',
    }),
    'queue-service': pikkuCLICommand({
      func: pikkuQueueService,
      description: 'Generate queue service wrapper',
    }),
    openapi: pikkuCLICommand({
      func: pikkuOpenAPI,
      description: 'Generate OpenAPI specification from HTTP routes',
    }),
    nextjs: pikkuCLICommand({
      func: pikkuNext,
      description: 'Generate Next.js backend and HTTP wrappers',
    }),
    enable: {
      description: 'Enable Pikku features',
      subcommands: {
        auth: pikkuCLICommand({
          func: enableAuth,
          description:
            'Configure Better Auth on the backend without adding sign-in pages',
          options: {
            providers: {
              type: 'string',
              description:
                'Comma-separated sign-in providers (google,email-password). Omit to review an existing setup.',
            },
          },
        }),
        analytics: pikkuCLICommand({
          func: enableAnalytics,
          description: 'Enable analytics ingestion',
        }),
        rpc: pikkuCLICommand({
          func: enableRpc,
          description: 'Enable public RPC endpoint',
        }),
        scenarios: pikkuCLICommand({
          func: enableScenarios,
          description: 'Enable scenario instrumentation functions',
        }),
        agent: pikkuCLICommand({
          func: enableAgent,
          description: 'Enable public agent endpoints',
        }),
        workflow: pikkuCLICommand({
          func: enableWorkflow,
          description: 'Generate workflow HTTP routes for exposed workflows',
        }),
        events: pikkuCLICommand({
          func: enableEvents,
          description:
            'Enable events scaffolding. Wire authorized subscriptions and SSE explicitly',
        }),
        'mesh-rpc': pikkuCLICommand({
          func: enableMeshRpc,
          description:
            'Enable the mesh RPC queue worker + HTTP endpoint (scaffolds rpc-mesh.gen.ts)',
        }),
        lint: pikkuCLICommand({
          func: enableLint,
          render: renderEnableLint,
          description:
            'Set up linting: a [lint] section in bunfig.toml with the type-aware promise rules at error, and a lint script. Never touches source.',
          options: {
            dryRun: {
              description:
                'Print the plan and diffs; write and install nothing',
              default: false,
            },
            strict: {
              description:
                'Also merge the strict preset (type-aware promise and throw rules, no-cycle, no-console and more) and set lint.strict in pikku.config.json',
              default: false,
            },
          },
        }),
        webhook: pikkuCLICommand({
          func: enableWebhook,
          description:
            'Enable the outgoing webhook delivery queue worker (scaffolds webhook.gen.ts)',
        }),
        'remote-jobs': pikkuCLICommand({
          func: enableRemoteJobs,
          description:
            'Enable the remote job inbox routes for queue and scheduled work (scaffolds remote-jobs.gen.ts)',
        }),
      },
    },
    backend: {
      description: 'Manage the named servers in backends',
      subcommands: {
        new: pikkuCLICommand({
          func: pikkuBackendNew,
          description:
            'Add a backend. The first creates a functions package with SQLite.',
          parameters: '<name>',
        }),
      },
    },
    app: {
      description:
        'The apps in `frontends`: create one, list them, and package one as a desktop or mobile app',
      subcommands: {
        new: pikkuCLICommand({
          func: pikkuAppNew,
          render: renderAppNew,
          description:
            'Add a frontend from the starter template, for a group the first app is not for',
          parameters: '<slug>',
          options: {
            serves: {
              description:
                'Who the app is for, in their own word (staff, customer, supplier, patient) — not a surface word',
            },
            virtualUsers: {
              description:
                'Comma-separated virtual user ids that sign into it; each must be in defineVirtualUsers({…})',
            },
            template: {
              description:
                'Template to scaffold from — a giget source or a path in the repo (defaults to gh:pikkujs/starter-template/apps/app)',
            },
            primary: {
              description: 'Make this the primary frontend',
              default: false,
            },
            install: {
              description: 'Run `bun install` afterwards',
              default: true,
            },
          },
        }),
        build: pikkuCLICommand({
          func: appBuild,
          description:
            "Run each frontend's own build script in its directory, side by side, skipping deploy: false",
          options: {
            onlyServed: {
              description:
                'Build only the frontend with "serve", which deploy plan embeds',
              default: false,
            },
            skipServed: {
              description: 'Build every frontend except the one with "serve"',
              default: false,
            },
          },
        }),
        list: pikkuCLICommand({
          func: appList,
          render: renderAppList,
          description: 'List every app, where it lives and what it ships as',
        }),
        native: {
          description:
            "Package an app as a desktop, Android or iOS app — the Tauri project in the app's src-tauri/",
          subcommands: {
            init: pikkuCLICommand({
              func: appNativeInit,
              render: renderAppNativeWrite,
              description:
                "Create the app's native project, or re-apply its config to one that exists",
              parameters: '<name>',
              options: {
                desktop: { description: 'Build for macOS, Windows and Linux' },
                android: { description: 'Build for Android' },
                ios: { description: 'Build for iOS' },
                identifier: {
                  description:
                    'Bundle id and Android package name, e.g. com.acme.shop — permanent once released (default: com.<npm scope>.<name>)',
                },
                productName: {
                  description: 'The name people see (default: the app name)',
                },
                url: {
                  description:
                    'Open a deployed server instead of bundling the frontend — nothing is packaged',
                },
                bundleServer: {
                  description:
                    'Ship the compiled pikku server inside the app as a sidecar. Desktop only; installed by `pikku deploy apply --provider standalone --runtime bun`',
                },
                plugins: {
                  description:
                    'Comma-separated native plugins: biometric, haptics, barcode-scanner, nfc, geolocation, notification, dialog, clipboard-manager, os, store',
                },
              },
            }),
            add: pikkuCLICommand({
              func: appNativeAdd,
              render: renderAppNativeWrite,
              description: 'Add native plugins to an app',
              parameters: '<name> [plugins...]',
            }),
            upgrade: pikkuCLICommand({
              func: appNativeUpgrade,
              render: renderAppNativeWrite,
              description:
                "Rewrite pikku's files in the native project from the config; yours are left alone",
              parameters: '<name>',
            }),
            check: pikkuCLICommand({
              func: appNativeCheck,
              render: renderAppNativeCheck,
              description:
                'Check native projects against the config, and apps against each other',
              parameters: '[name]',
            }),
          },
        },
      },
    },
    new: {
      description: 'Scaffold new functions and wirings',
      subcommands: {
        function: pikkuCLICommand({
          func: pikkuNewFunction,
          description: 'Create a new Pikku function file',
          parameters: '<name>',
          options: {
            type: {
              description:
                'Function type: func, sessionless (default), or void',
              short: 't',
              default: 'sessionless',
            },
          },
        }),
        wiring: pikkuCLICommand({
          func: pikkuNewWiring,
          description: 'Create a new wiring file',
          parameters: '<name>',
          options: {
            type: {
              description:
                'Wiring type: http (default), channel, scheduler, queue, mcp, cli, or trigger',
              short: 't',
              default: 'http',
            },
          },
        }),
        middleware: pikkuCLICommand({
          func: pikkuNewMiddleware,
          description: 'Create a new middleware file',
          parameters: '<name>',
          options: {
            type: {
              description: 'Middleware type: simple (default) or factory',
              short: 't',
              default: 'simple',
            },
          },
        }),
        permission: pikkuCLICommand({
          func: pikkuNewPermission,
          description: 'Create a new permission file',
          parameters: '<name>',
          options: {
            type: {
              description: 'Permission type: simple (default) or factory',
              short: 't',
              default: 'simple',
            },
          },
        }),
        addon: pikkuCLICommand({
          func: pikkuNewAddon,
          description: 'Scaffold a new addon package',
          parameters: '<name>',
          options: {
            displayName: {
              description:
                'Human-readable display name (defaults to PascalCase of name)',
            },
            description: {
              description:
                'Package description (defaults to "{displayName} integration for Pikku")',
            },
            category: {
              description: 'Forge category (defaults to "General")',
              default: 'General',
            },
            ui: {
              description:
                'Scaffold an addon that also ships screens, for the host to mount with wireAddon({ ui: true })',
              default: false,
            },
            dir: {
              description:
                'Override output directory (defaults to scaffold.addonDir or cwd)',
              short: 'd',
            },
            secret: {
              description: 'Include secret schema file',
              default: false,
            },
            variable: {
              description: 'Include variable definition file',
              default: false,
            },
            oauth: {
              description:
                'Include OAuth2 credential wiring; the API service reads its access token from the credential service',
              default: false,
            },
            credential: {
              description:
                'Per-user credential type (apikey, bearer, basic, or oauth2); with --openapi it defaults to what the spec declares',
            },
            auth: {
              description:
                'With --openapi: user (default — each user connects their own credential), shared (one secret behind every user), or none (public API)',
            },
            test: {
              description: 'Include test harness (default: true)',
              default: true,
            },
            openapi: {
              description:
                'Path or URL of an OpenAPI 3.x / Swagger 2.0 spec (YAML or JSON) to generate functions from, or the name of one in the registry catalogue (e.g. amazonaws.com:applicationcostprofiler)',
            },
            registry: {
              description:
                'Registry to look an --openapi name up in (default: the registry in pikku.config.json, else https://api.appi.studio)',
            },
            openapiHeader: {
              description:
                'Header sent when fetching --openapi from a URL, as "Name: value" (repeatable), for specs published only to authenticated requests',
            },
            tags: {
              description:
                'With --openapi: keep only operations with these tags',
            },
            include: {
              description:
                'With --openapi: keep only operations matching these globs (operationId, /path or "METHOD /path")',
            },
            exclude: {
              description:
                'With --openapi: drop operations matching these globs (operationId, /path or "METHOD /path")',
            },
            install: {
              description:
                'With --openapi inside an app: add the addon to the app — dependencies, wireAddon, auth wiring, base URL (default: on inside an app)',
            },
            authConfig: {
              description:
                'Path to an auth-config JSON overriding the spec (custom auth header, delegated login)',
            },
            mcp: {
              description:
                'Add mcp: true to generated functions (expose as MCP tools)',
              default: false,
            },
            camelCase: {
              description:
                'Convert snake_case property names to camelCase in generated Zod schemas',
              default: false,
            },
            build: {
              description:
                'Install and build the generated addon (an unbuilt addon exports a dist/ that does not exist yet, so every ref() into it is dead at runtime)',
              default: true,
            },
          },
        }),
      },
    },
    import: {
      description: 'Import workflows from other systems',
      subcommands: {
        n8n: pikkuCLICommand({
          func: pikkuImportN8n,
          description:
            'Import an n8n workflow JSON export (a single workflow, an export array, or a directory of exports) into Pikku workflow graphs + stub functions',
          parameters: '<file>',
          options: {
            out: {
              description:
                'Output directory (defaults to scaffold.functionDir or cwd)',
              short: 'o',
            },
            setup: {
              description:
                'After the import: install the addons it names (pikku addons add), run pikku all --tsc-summary, and print what each graph still needs (missing required inputs, stubs)',
              default: false,
            },
          },
        }),
      },
    },
    versions: {
      description: 'Manage function contract versions',
      subcommands: {
        init: pikkuCLICommand({
          func: pikkuVersionsInit,
          description: 'Initialize the version manifest (versions.pikku.json)',
          options: {
            force: {
              description: 'Overwrite existing manifest',
            },
          },
        }),
        check: pikkuCLICommand({
          func: pikkuVersionsCheck,
          description:
            'Validate function contracts against the version manifest',
        }),
        update: pikkuCLICommand({
          func: pikkuVersionsUpdate,
          description:
            'Update the version manifest with current contract hashes',
        }),
      },
    },
    binary: pikkuCLICommand({
      func: binary,
      description:
        'Compile a TypeScript entrypoint with Bun AOT (Bun 1.5+). Set PIKKU_COMPILE_AOT=0 for JIT.',
      options: {
        compileTarget: {
          description:
            'Override compilation target (e.g. bun-linux-x64). Defaults to targets in pikku.config.json.',
        },
      },
    }),
    deploy: {
      description: 'Deploy Pikku project to cloud infrastructure',
      subcommands: {
        plan: pikkuCLICommand({
          func: deployPlan,
          description:
            'Show deployment plan (what will be created, updated, deleted)',
          options: {
            provider: {
              description:
                "Deployment provider. Overrides deploy.provider and any backend's deploy.provider; with neither set the deploy is refused",
              short: 'p',
            },
            backend: {
              description:
                'Deploy only this backend (a key of "backends" in pikku.config.json). Default: every declared backend',
            },
            resultFile: {
              description:
                'Write structured JSON plan result to this file path',
            },
            platformServices: {
              description:
                "Set by a host: a platform services module (package or path) whose createPlatformServices runs over the services the build provides, and whose serverLifecycle runs around the app's. Repeat it to stack modules: they run in the order given. Refused by a provider that names its own modules",
              type: 'string[]',
            },
            providerModules: {
              description:
                'Set by a host: <provider>=<package or path>, a deploy provider laid over deploy.providers for this run, so a provider the project does not install can be used without editing its files. A path is read from the project root. Repeat it for several providers',
              type: 'string[]',
            },
          },
        }),
        apply: pikkuCLICommand({
          func: deployApply,
          description: 'Execute the deployment plan',
          options: {
            provider: {
              description:
                "Deployment provider. Overrides deploy.provider and any backend's deploy.provider; with neither set the deploy is refused",
              short: 'p',
            },
            backend: {
              description:
                'Deploy only this backend (a key of "backends" in pikku.config.json). Default: every declared backend',
            },
            runtime: {
              description:
                'The runtime the deploy must target. Refused unless the provider supports it (standalone: bun)',
            },
            fromPlan: {
              description:
                'Skip build pipeline, deploy from existing plan output',
              default: false,
            },
            resultFile: {
              description:
                'Write structured JSON deploy result to this file path',
            },
            platformServices: {
              description:
                "Set by a host: a platform services module (package or path) whose createPlatformServices runs over the services the build provides, and whose serverLifecycle runs around the app's. Only a build reads it, so it has no effect with --fromPlan. Repeat it to stack modules: they run in the order given. Refused by a provider that names its own modules",
              type: 'string[]',
            },
            providerModules: {
              description:
                'Set by a host: <provider>=<package or path>, a deploy provider laid over deploy.providers for this run, so a provider the project does not install can be used without editing its files. A path is read from the project root. Repeat it for several providers',
              type: 'string[]',
            },
          },
        }),
        info: pikkuCLICommand({
          func: deployInfo,
          description:
            'Show project deployment info (workers, queues, crons, secrets)',
          options: {
            provider: {
              description: 'Deployment provider (cloudflare, aws)',
              short: 'p',
            },
          },
        }),
      },
    },
    skills: {
      description:
        'Install bundled agent skills (Claude Code, opencode, pi; Codex/Gemini coming soon)',
      subcommands: {
        list: pikkuCLICommand({
          func: pikkuSkillsList,
          description:
            'List skills bundled with @pikku/cli and which are installed',
        }),
        install: pikkuCLICommand({
          func: pikkuSkillsInstall,
          description: 'Copy bundled skills into the current project',
          options: {
            agent: {
              description:
                'Target agent (claude | opencode | pi). Default: claude',
              default: 'claude',
            },
            only: {
              description:
                'Comma-separated list of skill names to install (default: all)',
            },
            core: {
              description:
                'Install skills whose frontmatter includes installGroups: [core]',
              default: false,
            },
            client: {
              description:
                'Install skills whose frontmatter includes installGroups: [client]',
              default: false,
            },
            update: {
              description: 'Overwrite existing skills if already installed',
              default: false,
            },
            agentExtensions: {
              description:
                'Comma-separated extension paths every projected agent loads — how a host that fences its writers or routes their model adds that to the agents it installs',
              type: 'string',
            },
            agentDir: {
              description:
                'Where to write the projected agents, overriding the harness default — an absolute path for a host whose agents live outside the project',
              type: 'string',
            },
            agentSkillDir: {
              description:
                'The skill directory a projected agent points at, for a host that relocates the installed skills afterwards',
              type: 'string',
            },
          },
        }),
      },
    },
    graph: pikkuCLICommand({
      func: pikkuGraph,
      description:
        'Show one function joined to the rest of the meta: what calls it (routes, channels, schedulers, queues, triggers, MCP, CLI, workflow steps, agent tools, other functions), what it calls, and the permissions and middleware that gate it. Use pikku graph asset image/png for harnesses that accept or produce that media type. Add --json for the full record.',
      parameters: '<functionId> [mediaType]',
    }),
    meta: {
      description: 'Inspect project metadata in machine-readable form',
      subcommands: {
        context: pikkuCLICommand({
          func: pikkuMetaContext,
          description:
            'A short map of the project: tables, workflows, permissions, screens, one line per function. --json or --full gives the whole planner document',
          options: {
            full: {
              description: 'Print the full JSON document',
              default: false,
              short: 'f',
            },
          },
        }),
        grep: pikkuCLICommand({
          func: pikkuMetaGrep,
          description:
            'Search the whole project: functions, workflows, wires, permissions, middleware, clients, tables and columns, screens, services, translations, models. Terms are word-aware and any can match: `invit` finds `invitation`, `a|b` means either',
          parameters: '<terms...>',
        }),
        db: pikkuCLICommand({
          func: pikkuMetaDb,
          description:
            'Where the project declares its tables and what they compile to; name tables to get their generated column types',
          parameters: '[tables...]',
        }),
        screens: pikkuCLICommand({
          func: pikkuMetaScreens,
          description:
            'Frontend routes: path, the RPCs the page reaches, and its page file',
        }),
        services: pikkuCLICommand({
          func: pikkuMetaServices,
          description:
            "The project's session fields, declared services and auth setup",
        }),
        clients: pikkuCLICommand({
          func: pikkuMetaClients,
          description:
            'Frontend-targeted metadata: exposed RPCs, workflows, channels with their input/output type names and descriptions',
        }),
        apply: pikkuCLICommand({
          func: pikkuMetaApply,
          description:
            'Apply a batch of edits to your own source, all-or-nothing. Takes JSON — a file, or stdin — of {operations: [{kind, sourceFile, exportedName, ...}]}, where kind is functionConfig, functionBody or agentConfig. Config edits are spliced into the original text, so formatting and comments survive, and a permission or tool written as an identifier brings its import with it. Nothing is written unless every operation resolves, so a batch either lands whole or not at all. Run `pikku all` once afterwards to refresh generated metadata.',
          parameters: '[file]',
        }),
        functions: {
          func: pikkuMetaFunctionsList,
          description: 'Inspect function metadata',
          subcommands: {
            list: pikkuCLICommand({
              func: pikkuMetaFunctionsList,
              description: 'List available functions (lightweight index)',
            }),
            get: pikkuCLICommand({
              func: pikkuMetaFunctionsGet,
              description: 'Get full metadata for a function id',
              parameters: '<functionId>',
            }),
          },
        },
        schemas: {
          func: pikkuMetaSchemasList,
          description: 'Inspect generated JSON schemas',
          subcommands: {
            list: pikkuCLICommand({
              func: pikkuMetaSchemasList,
              description: 'List generated JSON schema names',
            }),
            get: pikkuCLICommand({
              func: pikkuMetaSchemasGet,
              description: 'Get one generated JSON schema by name',
              parameters: '<schemaName>',
            }),
          },
        },
        workflows: {
          func: pikkuMetaWorkflowsList,
          description: 'Inspect workflow metadata',
          subcommands: {
            list: pikkuCLICommand({
              func: pikkuMetaWorkflowsList,
              description: 'List available workflows (lightweight index)',
            }),
            get: pikkuCLICommand({
              func: pikkuMetaWorkflowsGet,
              description: 'Get full metadata for a workflow id',
              parameters: '<workflowId>',
            }),
          },
        },
        middleware: {
          func: pikkuMetaMiddlewareList,
          description: 'Inspect middleware metadata',
          subcommands: {
            list: pikkuCLICommand({
              func: pikkuMetaMiddlewareList,
              description: 'List available middleware (lightweight index)',
            }),
            get: pikkuCLICommand({
              func: pikkuMetaMiddlewareGet,
              description: 'Get full metadata for a middleware id',
              parameters: '<middlewareId>',
            }),
          },
        },
        permissions: {
          func: pikkuMetaPermissionsList,
          description: 'Inspect permission metadata',
          subcommands: {
            list: pikkuCLICommand({
              func: pikkuMetaPermissionsList,
              description: 'List available permissions (lightweight index)',
            }),
            get: pikkuCLICommand({
              func: pikkuMetaPermissionsGet,
              description: 'Get full metadata for a permission id',
              parameters: '<permissionId>',
            }),
          },
        },
        wires: {
          func: pikkuMetaWiresList,
          description: 'Inspect wire metadata',
          subcommands: {
            list: pikkuCLICommand({
              func: pikkuMetaWiresList,
              description: 'List available wire types and counts',
            }),
            http: pikkuCLICommand({
              func: pikkuMetaWiresHttp,
              description: 'List HTTP wire entries',
            }),
            scheduler: pikkuCLICommand({
              func: pikkuMetaWiresScheduler,
              description: 'List scheduler wire entries',
            }),
            queue: pikkuCLICommand({
              func: pikkuMetaWiresQueue,
              description: 'List queue wire entries',
            }),
            channel: pikkuCLICommand({
              func: pikkuMetaWiresChannel,
              description: 'List channel wire entries',
            }),
            trigger: pikkuCLICommand({
              func: pikkuMetaWiresTrigger,
              description: 'List trigger wire entries',
            }),
            get: pikkuCLICommand({
              func: pikkuMetaWiresType,
              description: 'Get wire entries for a type',
              parameters: '<type>',
            }),
          },
        },
      },
    },
    info: pikkuCLICommand({
      func: pikkuInfoFunctions,
      description: 'Show information about Pikku project resources',
      options: {
        limit: {
          description: 'Maximum number of rows to display',
          default: '50',
        },
        verbose: {
          description: 'Show additional details (file paths, services, etc.)',
          default: false,
        },
      },
      subcommands: {
        functions: pikkuCLICommand({
          func: pikkuInfoFunctions,
          description: 'List all registered functions',
          options: {
            limit: {
              description: 'Maximum number of rows to display',
              default: '50',
            },
            verbose: {
              description: 'Show additional details (type, middleware, file)',
              default: false,
            },
            mock: {
              description:
                'Only the functions declared `mock: true` (no implementation yet)',
              default: false,
            },
          },
        }),
        tags: pikkuCLICommand({
          func: pikkuInfoTags,
          description:
            'List all tags with associated functions, middleware, and permissions',
          options: {
            limit: {
              description: 'Maximum number of rows to display',
              default: '50',
            },
            verbose: {
              description: 'Show names instead of counts',
              default: false,
            },
          },
        }),
        middleware: pikkuCLICommand({
          func: pikkuInfoMiddleware,
          description: 'List all middleware definitions',
          options: {
            limit: {
              description: 'Maximum number of rows to display',
              default: '50',
            },
            verbose: {
              description: 'Show additional details (sourceFile, services)',
              default: false,
            },
          },
        }),
        permissions: pikkuCLICommand({
          func: pikkuInfoPermissions,
          description: 'List all permission definitions',
          options: {
            limit: {
              description: 'Maximum number of rows to display',
              default: '50',
            },
            verbose: {
              description: 'Show additional details (sourceFile, services)',
              default: false,
            },
          },
        }),
      },
    }),
  },
})
