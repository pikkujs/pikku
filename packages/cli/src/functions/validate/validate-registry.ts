import { ensureInspectorEngine } from '../../inspector-engine.js'
import { isGitWorkTree, runGitLfsChecks } from './git-lfs-checks.js'
import { existsSync } from 'node:fs'
import { discoverTargets, type ValidateTarget } from './validate-targets.js'
import { validationProfile } from './validation-profile.js'
import { dirname, join, resolve } from 'node:path'
import type { CheckData } from '@pikku/core/check'
import { runVerify } from '@pikku/code-edit/verify'
import { isAddonPackage } from './checks/addon-package.check.js'
import * as PIKKU_CHECKS from './checks/index.js'
import { runCoreImportChecks } from './core-import-checks.js'
import { runTimerChecks } from './timer-checks.js'
import { isShadcnApp, runComponentChecks } from './component-checks.js'
import { mockedFunctions, runMockedFunctionChecks } from './mocks-checks.js'
import { runOxlintRun, runOxlintSetupChecks } from './oxlint-checks.js'
import { runPikkuBarrelChecks } from './pikku-barrel-checks.js'
import { runSharedProjectChecks } from './shared-checks.js'
import { runWorkspaceChecks } from './structure-checks.js'
import { runProjectChecks } from './project-checks.js'
import { runProjectLayoutChecks } from './project-layout-checks.js'
import { applyRuleSeverity } from './rule-severity.js'
import {
  CheckProjects,
  UnreadableConfigError,
  type LoadedCheck,
} from './check-projects.js'
import type { ValidateFinding as Finding } from './virtual-user-checks.js'

export { discoverTargets, type ValidateTarget }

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

const isProject = (dir: string) => validationProfile(dir) !== undefined
const isPlatform = (dir: string, options: ValidateOptions) =>
  !options.deployTarget && validationProfile(dir) === 'platform'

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

const VERIFY: ValidateCheck = {
  id: 'verify',
  subject: 'type-check and correctness check',
  applies: async ({ dir }, options) =>
    !!options.verify &&
    (!options.verify.rootDir || options.verify.rootDir === dir) &&
    existsSync(join(dir, 'pikku.config.json')),
  run: async ({ dir }, options) => runVerifyCheck(dir, options),
}

/** What `pikku lint` runs. */
const LINT: ValidateCheck[] = [
  {
    id: 'oxlint-setup',
    subject: 'oxlint setup',
    applies: async ({ dir }) => isProject(dir),
    run: async ({ dir }, options) =>
      runOxlintSetupChecks(dir, undefined, isPlatform(dir, options)),
  },
  {
    id: 'oxlint-run',
    subject: 'oxlint run',
    phase: 'last',
    applies: async ({ dir }) => isProject(dir),
    run: async ({ dir }, options) =>
      options.skipTypecheck ? [] : runOxlintRun(dir),
  },
]

/** `pikku validate` lints only when it guards a release. */
const releaseOnly = (check: ValidateCheck): ValidateCheck => ({
  ...check,
  applies: async (target, options) =>
    !!(options.strict || options.deployTarget) &&
    (await check.applies(target, options)),
})

/** The checks not yet written with `pikkuCheck`. */
const OLDER_CHECKS: ValidateCheck[] = [
  {
    id: 'app-project',
    subject: 'app project',
    // An addon also carries a pikku.config.json, and running the app-shaped
    // checks against one reports every app convention it has no reason to
    // follow — starting with a packages/functions/ it will never have.
    applies: async ({ dir }) => isProject(dir),
    run: async ({ dir }, options) =>
      (
        await runSharedProjectChecks(
          dir,
          isPlatform(dir, options),
          options.migrationsBase
        )
      ).findings,
  },
  {
    id: 'project-layout',
    subject: 'project layout',
    // `pikku all` warns about the layout; a strict run fails on it.
    applies: async ({ dir }, options) => !!options.strict && isProject(dir),
    run: async ({ dir }) => runProjectLayoutChecks(dir, { strict: true }),
  },
  {
    id: 'project-checks',
    subject: 'deploy-readiness check',
    applies: async ({ dir }) => isProject(dir),
    run: async ({ dir }, options) => {
      if (options.skipDeployChecks) return []
      const { findings, migrationsDir } = await runProjectChecks(dir, {
        skipTypecheck: options.skipTypecheck,
        migrationsBase: options.migrationsBase,
        deployTarget: options.deployTarget,
        withRegistryChecks: false,
        platform: isPlatform(dir, options),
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
  VERIFY,
  ...LINT.map(releaseOnly),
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
    run: async ({ dir }, options) =>
      runCoreImportChecks(dir, !!options.deployTarget),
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
    id: 'components',
    subject: 'shadcn components',
    // Any package with a components.json and a src/components/ui folder: what the shadcn CLI copies in carries literal text and physical left/right classes.
    applies: async ({ dir }) => isShadcnApp(dir),
    run: async ({ dir }) => runComponentChecks(dir),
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
    id: 'workspace',
    subject: 'shared dependency versions and subpath imports',
    // `pikku all` runs these for a project at the workspace root. A root it
    // never runs at is checked here.
    applies: async ({ dir, label }) =>
      label === '.' && !existsSync(join(dir, 'pikku.config.json')),
    run: async ({ dir }) => runWorkspaceChecks(dir),
  },
]

const checkData = (options: ValidateOptions): CheckData =>
  options.strict || options.deployTarget
    ? { release: options.deployTarget ? { to: options.deployTarget } : {} }
    : {}

/** The finding of a check that broke. */
const CHECK_FAILED = 'check-failed'

const couldNotStart = (
  title: string,
  dir: string,
  error: unknown
): Finding => ({
  id: CHECK_FAILED,
  severity: 'error',
  message: `The check "${title}" could not start: ${error instanceof Error ? error.message : String(error)}`,
  path: dir,
  fixHint: 'Fix what stops it. Until it runs, what it looks for is not known.',
})

/** `paymentTrigger` as the id its check is reported under: `payment-trigger`. */
const checkId = (exported: string): string =>
  exported.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase()

/** A `pikkuCheck` to run, whoever ships it. */
type Declared = {
  name: string
  title: string
  load: () => Promise<LoadedCheck>
  /** The project that declares it. Unset for one that ships with the CLI. */
  owner?: string
  /** What the add-on that ships it is wired as. */
  addon?: string
}

/** Runs a `pikkuCheck` as one entry of the plan. */
const fromCheck = (
  { name, title, load, owner, addon }: Declared,
  projects: CheckProjects
): ValidateCheck => {
  const prefix = addon ? `${addon}:` : ''
  const data = (options: ValidateOptions): CheckData => ({
    ...checkData(options),
    ...(addon ? { addon: { name: addon } } : {}),
  })
  /** Loaded once: a check file that hangs must not be waited for in every package. */
  let loading: Promise<LoadedCheck> | undefined
  const loaded = () => (loading ??= load())
  /** Why it could not be asked whether it applies, by folder. It is planned all the same, to say so. */
  const failures = new Map<string, unknown>()
  const failed = (dir: string, error: unknown): boolean => {
    const same = [...failures.values()].some(
      (known) => String(known) === String(error)
    )
    if (!same) failures.set(dir, error)
    return !same
  }
  return {
    id: prefix + checkId(name),
    subject: title,
    applies: async ({ dir }, options) => {
      let check: LoadedCheck
      try {
        check = await loaded()
      } catch (error) {
        // Said once, for the project that declares it.
        return owner === dir && failed(dir, error)
      }
      const looksHere =
        check.scope === 'package' || (owner ? owner === dir : isProject(dir))
      if (!looksHere) return false
      try {
        return await projects.applies(check, dir, data(options))
      } catch (error) {
        // The `app-project` check stops the run over that, naming the file.
        if (!owner && error instanceof UnreadableConfigError) return false
        return failed(dir, error)
      }
    },
    run: async ({ dir, project }, options) => {
      if (failures.has(dir)) {
        return [couldNotStart(title, dir, failures.get(dir))]
      }
      const found = await projects.run(await loaded(), dir, data(options))
      // A check that broke is not a rule the project can turn off.
      const broken = found.filter((f) => f.id === CHECK_FAILED)
      const reported = found
        .filter((f) => f.id !== CHECK_FAILED)
        .map((f) => ({ ...f, id: prefix + f.id }))
      // The project's rules hold in its packages, unless a package has its own.
      const rules = {
        ...(project ? projects.rules(project) : {}),
        ...projects.rules(dir),
      }
      return [...applyRuleSeverity(reported, rules), ...broken]
    },
  }
}

/** The checks a project declares or gets from its add-ons, from the list `pikku all` wrote. */
const declaredChecks = (
  dir: string,
  projects: CheckProjects
): ValidateCheck[] => {
  try {
    return Object.entries(projects.declared(dir)).map(([key, listed]) => {
      const addon = listed.addon?.name
      const name = addon ? key.slice(addon.length + 1) : key
      const load = () => projects.loadCheck(dir, name, listed)
      return fromCheck(
        { name, title: listed.title, load, owner: dir, addon },
        projects
      )
    })
  } catch (error) {
    const file = projects.listFile(dir)
    return [
      {
        id: 'declared-checks',
        subject: "The list of the project's checks can be read",
        applies: async (target) => target.dir === dir,
        run: async () => [
          {
            id: CHECK_FAILED,
            severity: 'error',
            message: `The list of the project's checks cannot be read: ${error instanceof Error ? error.message : String(error)}`,
            path: file,
            fixHint: 'Run `pikku all` to write it again.',
          },
        ],
      },
    ]
  }
}

/** Planned only when it has something to say. */
const checksCurrent = (dir: string, projects: CheckProjects): ValidateCheck => {
  let reason: string | undefined
  return {
    id: 'checks-current',
    subject: "The project's checks are the ones listed",
    applies: async (target) => {
      if (target.dir !== dir) return false
      try {
        reason = await projects.outOfDate(dir)
      } catch (error) {
        // The `app-project` check stops the run over that, naming the file.
        if (error instanceof UnreadableConfigError) return false
        reason = `Whether the list of checks is current cannot be told: ${error instanceof Error ? error.message : String(error)}`
      }
      return reason !== undefined
    },
    run: async () => [
      {
        id: CHECK_FAILED,
        severity: 'error',
        message: reason!,
        path: dir,
        fixHint: 'Run `pikku all` and fix what it reports.',
      },
    ],
  }
}

export type ValidationPlan = Array<{
  check: ValidateCheck
  target: ValidateTarget
}>

/** The nearest project a folder belongs to: itself, or one it is inside. */
const projectOf = (
  dir: string,
  projects: ReadonlyMap<string, unknown>
): string | undefined => {
  for (let at = dir; ; at = dirname(at)) {
    if (projects.has(at)) return at
    if (dirname(at) === at) return undefined
  }
}

export async function planValidation(
  root: string,
  options: ValidateOptions = {},
  projects = new CheckProjects()
): Promise<ValidationPlan> {
  const shipped = [
    ...OLDER_CHECKS,
    ...Object.entries(PIKKU_CHECKS).map(([name, check]) =>
      fromCheck({ name, title: check.title, load: async () => check }, projects)
    ),
  ]
  const plan: ValidationPlan = []
  const targets = await discoverTargets(resolve(root))
  const declared = new Map(
    targets
      .filter(({ dir }) => isProject(dir))
      .map(({ dir }) => [
        dir,
        [checksCurrent(dir, projects), ...declaredChecks(dir, projects)],
      ])
  )
  for (const found of targets) {
    const target = { ...found, project: projectOf(found.dir, declared) }
    const own = declared.get(target.project ?? '') ?? []
    for (const check of [...shipped, ...own]) {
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

/** One validation: its plan, and what its checks have found so far. */
export class ValidateRun {
  private findings: Finding[] = []
  private ran: ValidateReport['ran'] = []

  private constructor(
    private root: string,
    private options: ValidateOptions,
    public plan: ValidationPlan
  ) {}

  static async start(
    root: string,
    options: ValidateOptions = {}
  ): Promise<ValidateRun> {
    await ensureInspectorEngine()
    if (!options.verify?.codegen) {
      return new ValidateRun(root, options, await planValidation(root, options))
    }
    // Codegen decides which checks there are and what they read, so it comes
    // before the plan and not as one of its steps.
    const first: ValidationPlan = []
    for (const target of await discoverTargets(resolve(root))) {
      if (await VERIFY.applies(target, options)) {
        first.push({ check: VERIFY, target })
      }
    }
    const run = new ValidateRun(root, options, first)
    for (const index of first.keys()) await run.run(index)
    run.plan = (await planValidation(root, options)).filter(
      ({ check }) => check !== VERIFY
    )
    return run
  }

  /** A run of the lint checks alone, over every target they apply to. */
  static async lint(root: string): Promise<ValidateRun> {
    const plan: ValidationPlan = []
    const targets = await discoverTargets(resolve(root))
    for (const check of LINT) {
      for (const target of targets) {
        if (await check.applies(target, {})) plan.push({ check, target })
      }
    }
    return new ValidateRun(root, {}, plan)
  }

  async run(index: number): Promise<void> {
    const { check, target } = this.plan[index]!
    this.findings.push(...(await check.run(target, this.options)))
    this.ran.push({
      checkId: check.id,
      subject: check.subject,
      target: target.label,
    })
  }

  report(): ValidateReport {
    return {
      ok: !this.findings.some(
        (f) => f.severity === 'error' || f.severity === 'critical'
      ),
      root: this.root,
      ran: this.ran,
      findings: this.findings,
    }
  }
}

export async function runValidate(
  root: string,
  options: ValidateOptions = {}
): Promise<ValidateReport> {
  const run = await ValidateRun.start(root, options)
  for (const index of run.plan.keys()) await run.run(index)
  return run.report()
}

/** The oxlint setup and then the run, for every app project under `root`. */
export async function runLint(root: string): Promise<ValidateReport> {
  const run = await ValidateRun.lint(root)
  for (const index of run.plan.keys()) await run.run(index)
  return run.report()
}
