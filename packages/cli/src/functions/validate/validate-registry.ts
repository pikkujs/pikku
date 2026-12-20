import { ensureInspectorEngine } from '../../inspector-engine.js'
import { runCollectionRoleChecks } from './collection-role-checks.js'
import { isGitWorkTree, runGitLfsChecks } from './git-lfs-checks.js'
import { existsSync, readFileSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { runVerify } from '@pikku/code-edit/verify'
import {
  isAddonPackage,
  runAddonPackageChecks,
} from './addon-package-checks.js'
import { runCoreImportChecks } from './core-import-checks.js'
import { runTimerChecks } from './timer-checks.js'
import { declaredBlockPackages, runBlockChecks } from './block-checks.js'
import { isShadcnApp, runComponentChecks } from './component-checks.js'
import { hasInlangProject, runI18nChecks } from './i18n-checks.js'
import {
  mockedFunctions,
  runMockedFunctionChecks,
  runMocksChecks,
  usesMocks,
} from './mocks-checks.js'
import {
  hasPlaceholderSurface,
  runPlaceholderBrandChecks,
} from './placeholder-brand-checks.js'
import { runOxlintRun, runOxlintSetupChecks } from './oxlint-checks.js'
import { hasAppStyles, runStylingChecks } from './styling-checks.js'
import { runPikkuBarrelChecks } from './pikku-barrel-checks.js'
import { runScaffoldDuplicateChecks } from './scaffold-duplicate-checks.js'
import { runSharedProjectChecks } from './shared-checks.js'
import { runProjectChecks } from './project-checks.js'
import { runProjectLayoutChecks } from './project-layout-checks.js'
import { runTypeIdentityChecks } from './type-identity-checks.js'
import { runWorkspaceExportsChecks } from './workspace-exports-checks.js'
import type { ValidateFinding as Finding } from './virtual-user-checks.js'

export type ValidateTarget = {
  /** Absolute directory the check runs against. */
  dir: string
  /** How the target is named in output — repo-relative, or "." for the root. */
  label: string
}

/**
 * A check plus the condition under which it means anything.
 *
 * `pikku validate` runs every check whose precondition holds, wherever it
 * holds. It deliberately does not detect a project *kind* and then dispatch:
 * the repos that motivated this are several kinds at once — the addons
 * monorepo is a workspace containing 217 publishable addons — and any
 * single-kind guess is wrong for them. Preconditions compose where a mode
 * would have had to pick.
 */
export type ValidateCheck = {
  id: string
  /** What this check is for, shown when reporting what ran. */
  subject: string
  /**
   * `'last'` checks run after every other check, across all targets. For work
   * that is slow or whose result is only useful once the cheap, structural
   * findings are out of the way (running a linter over the app).
   */
  phase?: 'last'
  applies: (
    target: ValidateTarget,
    options: ValidateOptions
  ) => Promise<boolean>
  run: (target: ValidateTarget, options: ValidateOptions) => Promise<Finding[]>
}

export type ProjectChecksHook = (request: {
  root: string
  migrationsDir?: string
  deployTarget?: string
}) => Promise<Finding[]>

export type ValidateOptions = {
  /** Release mode: project-layout findings and unfetched LFS pointers are errors. */
  strict?: boolean
  skipTypecheck?: boolean
  skipDeployChecks?: boolean
  migrationsBase?: string
  deployTarget?: string
  projectChecks?: ProjectChecksHook
  /** Runs the type-checks and correctness checks. Left out, they do not run. */
  verify?: {
    codegen?: boolean
    strict?: boolean
    skipFrontends?: boolean
    pikkuCli?: string
    /** Check this project alone. Unset, every project under the root is checked. */
    rootDir?: string
  }
}

/** A hand-written `types/application-types.d.ts` beside package.json. */
const ADDON_MARKER = join('types', 'application-types.d.ts')

/**
 * A directory with its own pikku.config.json that is a project: not an addon,
 * and not the `main` package of a project, which is validated through the
 * project root that holds it.
 */
const isAppProject = (dir: string): boolean => {
  const config = join(dir, 'pikku.config.json')
  if (!existsSync(config) || existsSync(join(dir, ADDON_MARKER))) return false
  try {
    return JSON.parse(readFileSync(config, 'utf8')).main !== true
  } catch {
    return true
  }
}

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.pikku',
  '.pikku-runtime',
  'coverage',
  '.next',
  '.yarn',
])

/**
 * Every directory under `root` that holds a package.json.
 *
 * Walking beats reading the `workspaces` globs: the field is an array in one
 * repo and `{ packages: [...] }` in the next, spells the same layout as
 * `packages/**` or as six explicit globs, and a package that is real but
 * unlisted is exactly the kind of thing worth validating. Over-collecting is
 * harmless here because the preconditions decide what actually runs.
 */
export async function discoverTargets(
  root: string,
  maxDepth = 5
): Promise<ValidateTarget[]> {
  const targets: ValidateTarget[] = []

  const visit = async (dir: string, depth: number): Promise<void> => {
    if (existsSync(join(dir, 'package.json'))) {
      targets.push({ dir, label: relative(root, dir) || '.' })
    }
    if (depth >= maxDepth) return
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) continue
      await visit(join(dir, entry.name), depth + 1)
    }
  }

  await visit(root, 0)
  return targets
}

/**
 * The type-checks and the correctness checks. A failed step is an error even
 * when it left no finding, because a compiler that died proved nothing.
 */
const runVerifyCheck = async (
  dir: string,
  options: ValidateOptions
): Promise<Finding[]> => {
  const result = await runVerify({
    rootDir: dir,
    codegen: options.verify?.codegen ?? false,
    typecheck: !options.skipTypecheck,
    frontends: !options.skipTypecheck && !options.verify?.skipFrontends,
    strict: options.verify?.strict ?? false,
    pikkuCli: options.verify?.pikkuCli,
  })
  const findings: Finding[] = result.findings.map((f) => ({
    id: f.id,
    ...(f.code ? { code: f.code } : {}),
    severity: f.severity,
    message: f.message,
    path: f.file ? join(dir, f.file) + (f.line ? `:${f.line}` : '') : dir,
    fixHint: f.hint ?? '',
  }))
  if (!result.ok && !findings.some((f) => f.severity === 'error')) {
    const failed = result.steps.filter((s) => !s.ok).map((s) => s.id)
    findings.push({
      id: 'verify-step-failed',
      severity: 'error',
      message: `${failed.join(', ')} failed without reporting a finding`,
      path: dir,
      fixHint: 'Run the failed step by hand to see its output.',
    })
  }
  return findings
}

export const CHECKS: ValidateCheck[] = [
  {
    id: 'app-project',
    subject: 'app project',
    // An addon also carries a pikku.config.json, and running the app-shaped
    // checks against one reports every app convention it has no reason to
    // follow — starting with a packages/functions/ it will never have.
    applies: async ({ dir }) => isAppProject(dir),
    run: async ({ dir }) => (await runSharedProjectChecks(dir)).findings,
  },
  {
    id: 'project-layout',
    subject: 'project layout',
    // Every app project: one pikku.config.json at the top level, db/ beside it,
    // and #pikku/* resolving to <config dir>/.pikku.
    applies: async ({ dir }) => isAppProject(dir),
    run: async ({ dir }, options) =>
      runProjectLayoutChecks(dir, { strict: options.strict }),
  },
  {
    id: 'project-checks',
    subject: 'deploy-readiness check',
    applies: async ({ dir }) => isAppProject(dir),
    run: async ({ dir }, options) => {
      if (options.skipDeployChecks) return []
      const { findings, migrationsDir } = await runProjectChecks(dir, {
        skipTypecheck: options.skipTypecheck,
        migrationsBase: options.migrationsBase,
        deployTarget: options.deployTarget,
        withRegistryChecks: false,
      })
      if (!options.projectChecks) return findings
      return [
        ...findings,
        ...(await options.projectChecks({
          root: dir,
          migrationsDir,
          deployTarget: options.deployTarget,
        })),
      ]
    },
  },
  {
    id: 'verify',
    subject: 'type-check and correctness check',
    applies: async ({ dir }, options) =>
      !!options.verify &&
      (!options.verify.rootDir || options.verify.rootDir === dir) &&
      existsSync(join(dir, 'pikku.config.json')),
    run: async ({ dir }, options) => runVerifyCheck(dir, options),
  },
  {
    id: 'scaffold-duplicates',
    subject: 'scaffolded output elsewhere in the project',
    // An addon has no scaffold to duplicate.
    applies: async ({ dir }) => isAppProject(dir),
    run: async ({ dir }) => runScaffoldDuplicateChecks(dir),
  },
  {
    id: 'collection-system-role',
    subject: 'collection grant',
    applies: async ({ dir }) => existsSync(join(dir, 'db', 'collections.ts')),
    run: async ({ dir }) => runCollectionRoleChecks(dir),
  },
  {
    id: 'oxlint-setup',
    subject: 'oxlint setup',
    // App only. oxlint is how a forgotten `await` on an async helper (a webhook
    // signature check, `if (!verify(sig))`) is caught, and tsc does not.
    applies: async ({ dir }) => isAppProject(dir),
    run: async ({ dir }) => runOxlintSetupChecks(dir),
  },
  {
    id: 'oxlint-run',
    subject: 'oxlint run',
    phase: 'last',
    applies: async ({ dir }) => isAppProject(dir),
    run: async ({ dir }, options) =>
      options.skipTypecheck ? [] : runOxlintRun(dir),
  },
  {
    id: 'mocks',
    subject: 'mocks and stub hooks',
    // Only where there is a .mocks/ directory or a stub hook call. A project
    // without either has no mocks to check and sees no change.
    applies: async ({ dir }) => isAppProject(dir) && (await usesMocks(dir)),
    run: async ({ dir }) => runMocksChecks(dir),
  },
  {
    id: 'mock-functions',
    subject: 'mocked-function check',
    // Any built Pikku project, addon included (an addon publishes its
    // functions too), that declares a mocked function. A project without one
    // sees no change.
    applies: async ({ dir }) =>
      existsSync(join(dir, 'pikku.config.json')) &&
      mockedFunctions(dir).length > 0,
    run: async ({ dir }, options) =>
      runMockedFunctionChecks(dir, { publish: !options.skipDeployChecks }),
  },
  {
    id: 'placeholder-brand',
    subject: 'template names left in the brand',
    applies: async ({ dir }) => isAppProject(dir) && hasPlaceholderSurface(dir),
    run: async ({ dir }) => runPlaceholderBrandChecks(dir),
  },
  {
    id: 'app-custom-css',
    subject: 'app styling (Tailwind classes, no stylesheets of its own)',
    applies: async ({ dir }) => isAppProject(dir) && hasAppStyles(dir),
    run: async ({ dir }) => runStylingChecks(dir),
  },
  {
    id: 'pikku-barrel',
    subject: 'app tier imports',
    // Every Pikku project, addon included: an addon never generates the wiring
    // leaves, so a barrel import there is the one that used to compile against
    // a hub whose re-exports had quietly been dropped.
    applies: async ({ dir }) => existsSync(join(dir, 'pikku.config.json')),
    run: async ({ dir }) => runPikkuBarrelChecks(dir),
  },
  {
    id: 'core-import',
    subject: 'app tier imports',
    // Every Pikku project, addon included: an addon generates its own leaves
    // under `#pikku/addon/*` and its functions are as typed against them as an
    // application's are.
    applies: async ({ dir }) => existsSync(join(dir, 'pikku.config.json')),
    run: async ({ dir }) => runCoreImportChecks(dir),
  },
  {
    id: 'worker-timers',
    subject: 'timers in code a Worker runs',
    // Every Pikku project, addon included: an addon's functions are bundled
    // into the same Workers as the app's.
    applies: async ({ dir }) => existsSync(join(dir, 'pikku.config.json')),
    run: async ({ dir }) => runTimerChecks(dir),
  },
  {
    id: 'i18n',
    subject: 'translations for live languages',
    // Any package with an inlang project. Only the locales it lists in
    // settings.json (the ones the site serves) are held to full translation.
    applies: async ({ dir }) => hasInlangProject(dir),
    run: async ({ dir }) => runI18nChecks(dir),
  },
  {
    id: 'blocks',
    subject: 'block set',
    applies: async ({ dir, label }) =>
      label === '.' && declaredBlockPackages(dir) !== undefined,
    run: async ({ dir }) => runBlockChecks(dir, await discoverTargets(dir)),
  },
  {
    id: 'components',
    subject: 'shadcn components',
    // Any package with a components.json and a src/components/ui folder: what the shadcn CLI copies in carries literal text and physical left/right classes.
    applies: async ({ dir }) => isShadcnApp(dir),
    run: async ({ dir }) => runComponentChecks(dir),
  },
  {
    id: 'addon-package',
    subject: 'addon',
    applies: async ({ dir }) => isAddonPackage(dir),
    run: async ({ dir }) => runAddonPackageChecks(dir),
  },
  {
    id: 'git-lfs',
    subject: 'Git LFS setup',
    // Root only, since attributes and the index belong to the repository, and
    // only inside a work tree: a copied or deployed directory has neither.
    applies: async ({ dir, label }) =>
      label === '.' &&
      (existsSync(join(dir, 'pikku.config.json')) ||
        (await isAddonPackage(dir))) &&
      isGitWorkTree(dir),
    run: async ({ dir }, { strict }) => runGitLfsChecks(dir, { strict }),
  },
  {
    id: 'type-identity',
    subject: 'shared dependency versions',
    // Root of an installed tree only. A linked or skewed dependency is a
    // property of the install as a whole, so running this per workspace package reports the
    // same pair N times — and with nothing installed there is nothing to
    // compare.
    applies: async ({ dir, label }) =>
      label === '.' && existsSync(join(dir, 'node_modules')),
    run: async ({ dir }) => runTypeIdentityChecks(dir),
  },
  {
    id: 'workspace-exports',
    subject: 'workspace subpath imports',
    // Root only: the check pairs an import in one package with the exports map
    // of another, so it needs the whole tree in view. Per-package it would see
    // the consumer without the producer and report nothing.
    applies: async ({ label }) => label === '.',
    run: async ({ dir }) => runWorkspaceExportsChecks(dir),
  },
]

export type ValidationPlan = Array<{
  check: ValidateCheck
  target: ValidateTarget
}>

export async function planValidation(
  root: string,
  options: ValidateOptions = {}
): Promise<ValidationPlan> {
  const plan: ValidationPlan = []
  for (const target of await discoverTargets(root)) {
    for (const check of CHECKS) {
      if (await check.applies(target, options)) plan.push({ check, target })
    }
  }
  // Stable: `'last'` checks go after everything else, in discovery order.
  return [
    ...plan.filter((p) => p.check.phase !== 'last'),
    ...plan.filter((p) => p.check.phase === 'last'),
  ]
}

export type ValidateReport = {
  ok: boolean
  root: string
  /** What ran, so a clean result can say what it actually looked at. */
  ran: Array<{ checkId: string; subject: string; target: string }>
  findings: Finding[]
}

export async function runValidate(
  root: string,
  options: ValidateOptions = {}
): Promise<ValidateReport> {
  await ensureInspectorEngine()
  const plan = await planValidation(root, options)
  const findings: Finding[] = []
  const ran: ValidateReport['ran'] = []

  for (const { check, target } of plan) {
    findings.push(...(await check.run(target, options)))
    ran.push({
      checkId: check.id,
      subject: check.subject,
      target: target.label,
    })
  }

  return {
    ok: !findings.some(
      (f) => f.severity === 'error' || f.severity === 'critical'
    ),
    root,
    ran,
    findings,
  }
}
