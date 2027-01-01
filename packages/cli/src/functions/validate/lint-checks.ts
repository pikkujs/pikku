import { execFile } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { readFile, realpath } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { parse as parseToml, stringify as stringifyToml } from 'smol-toml'
import type { ValidateFinding } from './virtual-user-checks.js'
import { applyRuleSeverity } from './rule-severity.js'
import {
  defaultScaffoldDir,
  projectSourceDirs,
} from '../../utils/project-packages.js'

/**
 * Rules `pikku validate` insists are on, at `error`, with type information.
 *
 * Webhook verification helpers are async. A caller that forgets `await` holds a
 * truthy Promise, so `if (!verify(sig)) reject()` accepts every request and
 * `tsc` does not flag the `!` form. These two rules (type-aware, so they need
 * type information) flag every shape of it: a negated or `&&`-ed promise, a
 * promise stored then branched on, and a bare un-awaited call.
 *
 * `no-empty` reports an empty `catch {}`, which turns a real failure into
 * "nothing happened". A comment inside the block is how a deliberate one says so.
 *
 * The last three stop the type checker and the linter being switched off from
 * inside the code: `@ts-ignore` / `@ts-nocheck`, a blanket `eslint-disable` /
 * naming no rule, and `any`.
 */
export const LINT_REQUIRED_RULES = [
  'typescript/no-misused-promises',
  'typescript/no-floating-promises',
  'no-empty',
  'typescript/ban-ts-comment',
  'typescript/no-explicit-any',
  'unicorn/no-abusive-eslint-disable',
] as const

type RequiredRule = (typeof LINT_REQUIRED_RULES)[number]

export const pluginOf = (rule: string): string | undefined =>
  rule.includes('/') ? rule.split('/')[0] : undefined

/** A rule option that keeps the rule on while switching off the case it is required for. */
export type DefeatingOption = {
  option: string
  defeats: (value: unknown) => boolean
  consequence: string
}

/** Removing any of these options restores a default that covers the case. */
export const DEFEATING_OPTIONS: Partial<
  Record<RequiredRule, DefeatingOption[]>
> = {
  'typescript/no-misused-promises': [
    {
      option: 'checksConditionals',
      defeats: (v) => v === false,
      consequence: '`if (!verify(sig))` is not reported',
    },
  ],
  'no-empty': [
    {
      option: 'allowEmptyCatch',
      defeats: (v) => v === true,
      consequence: 'an empty `catch {}` is not reported',
    },
  ],
  'typescript/ban-ts-comment': [
    {
      option: 'ts-ignore',
      defeats: (v) => v !== true,
      consequence: '`// @ts-ignore` is allowed',
    },
    {
      option: 'ts-nocheck',
      defeats: (v) => v !== true,
      consequence: '`// @ts-nocheck` is allowed',
    },
    {
      option: 'ts-expect-error',
      defeats: (v) => v === false,
      consequence: '`// @ts-expect-error` is allowed without a reason',
    },
  ],
  'typescript/no-explicit-any': [
    {
      option: 'ignoreRestArgs',
      defeats: (v) => v === true,
      consequence: '`...args: any[]` is not reported',
    },
  ],
}

/** The options of a rule value, flat (a config file) or nested (`--print-config`). */
export const ruleOptions = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value)
    ? value
        .slice(1)
        .flat()
        .filter(
          (o): o is Record<string, unknown> =>
            !!o && typeof o === 'object' && !Array.isArray(o)
        )
    : []

/** Each option in `value` that defeats `rule`, with the object holding it. */
export const defeatingOptionsIn = (
  rule: string,
  value: unknown
): Array<{ holder: Record<string, unknown>; defeat: DefeatingOption }> => {
  const defeats = DEFEATING_OPTIONS[rule as RequiredRule] ?? []
  return ruleOptions(value).flatMap((holder) =>
    defeats
      .filter((d) => d.option in holder && d.defeats(holder[d.option]))
      .map((defeat) => ({ holder, defeat }))
  )
}

/** A `no-restricted-imports` path: the whole module, or only the named exports. */
export type RestrictedPath = { name: string; importNames?: string[] }

/** A `no-restricted-properties` entry: `object.property`. */
export type RestrictedProperty = { object: string; property: string }

const FS_MODULES = [
  'fs',
  'node:fs',
  'fs/promises',
  'node:fs/promises',
  'fs-extra',
  'graceful-fs',
]

const CHILD_PROCESS_MODULES = [
  'child_process',
  'node:child_process',
  'execa',
  'cross-spawn',
  'shelljs',
]

const CLI_PARSER_MODULES = ['commander', 'yargs', 'minimist']

export type PolicyKey =
  | 'enforceContentService'
  | 'enforceVariablesService'
  | 'enforceSupervisor'
  | 'enforceCliCommands'
  | 'enforceThrowingQueries'
  | 'enforceCardState'
  | 'enforceTypedErrors'
  | 'enforcePermissionGate'
  | 'enforceNoSessionGuard'
  | 'enforceFunctionStyle'
  | 'enforceBlocks'
  | 'enforceBlockLook'
export type PolicyLevel = 'off' | 'warn' | 'error'
export type PolicyLevels = Record<PolicyKey, PolicyLevel>

const restrictedImports = (paths: RestrictedPath[], message: string) => [
  'error',
  {
    paths: paths.map((p) => ({ ...p, allowTypeImports: true, message })),
  },
]

/**
 * Objects that reach the runtime globals. the rule matches a bare
 * `{ object, property }` only, never a dotted object, so `globalThis.process`
 * is restricted as the property `process` of `globalThis`.
 */
const GLOBAL_OBJECTS = ['globalThis', 'global', 'self']
const viaGlobals = (property: string): RestrictedProperty[] =>
  GLOBAL_OBJECTS.map((object) => ({ object, property }))

const restrictedProperties = (
  properties: RestrictedProperty[],
  message: string
) => ['error', ...properties.map((p) => ({ ...p, message }))]

/** The lint plugin `@pikku/cli` ships, as `plugins` in bunfig.toml names it. */
export const LINT_PIKKU_PLUGIN = '@pikku/cli/lint'

/** The Pikku plugin's rules the active policies turn on. */
export const policyPluginRules = (levels: PolicyLevels): string[] =>
  (Object.keys(LINT_POLICY_RULES) as PolicyKey[])
    .filter((key) => levels[key] !== 'off')
    .flatMap((key) => Object.keys(LINT_POLICY_RULES[key].rules))
    .filter((rule) => pluginOf(rule) === 'pikku')

/** `plugins` the active policies need loaded; empty when none does. */
export const policyPlugins = (levels: PolicyLevels): string[] =>
  policyPluginRules(levels).length > 0 ? [LINT_PIKKU_PLUGIN] : []

/**
 * Rules a `pikku.config.json` `lint` key requires while it is not `'off'`.
 * Unlike LINT_REQUIRED_RULES these may be relaxed per file through
 * `overrides`: tests, bootstrap and tooling legitimately read the disk, the
 * environment and the command line. Several keys share `no-restricted-imports`
 * and `no-restricted-properties`; `activePolicyRules` merges their entries.
 */
export const LINT_POLICY_RULES: Record<
  PolicyKey,
  { use: string; rules: Record<string, unknown> }
> = {
  enforceContentService: {
    use: 'the `content` service, which is keyed, project-scoped, and signs reads and writes',
    rules: {
      'no-restricted-imports': restrictedImports(
        FS_MODULES.map((name) => ({ name })),
        'Use the `content` service: keyed, project-scoped, with signed reads and writes.'
      ),
      'typescript/no-require-imports': 'error',
    },
  },
  enforceVariablesService: {
    use: 'the `variables` service for values and the `secrets` service for secrets',
    rules: {
      'no-restricted-properties': restrictedProperties(
        [{ object: 'process', property: 'env' }, ...viaGlobals('process')],
        'Use the `variables` service for values and the `secrets` service for secrets.'
      ),
    },
  },
  enforceSupervisor: {
    use: 'the Supervisor, which owns child processes, their lifecycle and their output',
    rules: {
      'no-restricted-imports': restrictedImports(
        CHILD_PROCESS_MODULES.map((name) => ({ name })),
        'Run processes through the Supervisor, not child_process.'
      ),
      'typescript/no-require-imports': 'error',
      'no-restricted-properties': restrictedProperties(
        [
          { object: 'Bun', property: 'spawn' },
          { object: 'Bun', property: 'spawnSync' },
          { object: 'Bun', property: '$' },
          ...viaGlobals('Bun'),
        ],
        'Run processes through the Supervisor, not Bun.spawn.'
      ),
    },
  },
  enforceCliCommands: {
    use: 'a `pikku` CLI command, which receives typed input instead of reading argv',
    rules: {
      'no-restricted-imports': restrictedImports(
        [
          ...CLI_PARSER_MODULES.map((name) => ({ name })),
          { name: 'node:util', importNames: ['parseArgs'] },
          { name: 'util', importNames: ['parseArgs'] },
        ],
        'Expose a `pikku` CLI command rather than parsing argv.'
      ),
      'no-restricted-properties': restrictedProperties(
        [
          { object: 'process', property: 'argv' },
          { object: 'Bun', property: 'argv' },
          { object: 'Deno', property: 'args' },
          ...viaGlobals('process'),
          ...viaGlobals('Bun'),
          ...viaGlobals('Deno'),
        ],
        'Expose a `pikku` CLI command rather than reading argv.'
      ),
    },
  },
  enforceThrowingQueries: {
    use: '`executeTakeFirstOrThrow(() => new SomeError())`, one statement instead of a query and a check',
    rules: {
      'pikku/prefer-execute-take-first-or-throw': 'error',
    },
  },
  enforceTypedErrors: {
    use: 'a typed error from `#pikku/error`, which gives the caller the right status',
    rules: {
      'pikku/no-plain-error': 'error',
    },
  },
  enforcePermissionGate: {
    use: '`permissions`, where authorization can be seen and reused',
    rules: {
      'pikku/no-forbidden-in-function': 'error',
    },
  },
  enforceNoSessionGuard: {
    use: 'the session the runner already requires',
    rules: {
      'pikku/no-session-guard': 'error',
    },
  },
  enforceCardState: {
    use: '`state` on the action, which changes the card without a request',
    rules: {
      'pikku/no-card-only-function': 'error',
    },
  },
  enforceFunctionStyle: {
    use: 'exported const arrows and a blank line between functions and callback steps',
    rules: {
      'pikku/export-const-arrow': 'error',
      'pikku/function-spacing': 'error',
    },
  },
  enforceBlocks: {
    use: 'the component library, or an `own-part:` comment that says why not',
    rules: {
      'pikku/no-raw-control': 'error',
      'pikku/no-idle-own-part': 'error',
    },
  },
  enforceBlockLook: {
    use: 'components from the library, or an `own-part:` comment that says why not',
    rules: {
      'pikku/no-own-look': 'error',
    },
  },
}

export const LINT_TEST_FILES = [
  '**/*.test.ts',
  '**/*.test.tsx',
  '**/*.spec.ts',
  '**/*.spec.tsx',
]

/** Entry points and tooling, where the policy rules are off in the config `pikku enable lint` writes. */
export const LINT_BOOTSTRAP_FILES = [
  '**/start.ts',
  '**/server.ts',
  '**/bin/**',
  '**/scripts/**',
  '**/artifacts/**',
]

export const LINT_EXEMPT_FILES = [...LINT_BOOTSTRAP_FILES, ...LINT_TEST_FILES]

/** Where components are made, so raw elements belong there. */
export const LINT_LIBRARY_FILES = ['**/components/ui/**', '**/*.stories.tsx']

/** The rules that are off in LINT_LIBRARY_FILES. */
export const LINT_LIBRARY_RULES = [
  'pikku/no-raw-control',
  'pikku/no-idle-own-part',
  'pikku/no-own-look',
]

/**
 * The opt-in strict preset (`lint.strict: true`, `pikku enable lint --strict`),
 * on top of LINT_REQUIRED_RULES and the policy rules. Built-in rules
 * only. Rules the preset sets to `off` are documented, never validated: each
 * conflicts with a Pikku convention.
 *
 * - `require-await`: a Pikku function is `async` by contract, even when its body awaits nothing.
 * - `import/no-default-export`, `oxc/no-barrel-file`: the generated `.pikku` output and `index.ts` files are both.
 * - `no-param-reassign`: Pikku middleware and permission hooks mutate the wire they are handed.
 * - `import/no-unassigned-import`: generated side-effect imports.
 * - pedantic style rules: not enabled, so no entry is needed.
 */
export const LINT_STRICT_RULES: Record<string, 'error' | 'warn' | 'off'> = {
  'typescript/no-floating-promises': 'error',
  'typescript/no-misused-promises': 'error',
  'typescript/await-thenable': 'error',
  'typescript/only-throw-error': 'error',
  eqeqeq: 'error',
  'no-new-func': 'error',
  'prefer-promise-reject-errors': 'error',
  'typescript/ban-ts-comment': 'error',
  'typescript/consistent-type-imports': 'error',
  'import/no-cycle': 'error',
  'unicorn/no-process-exit': 'error',
  'no-await-in-loop': 'warn',
  'typescript/no-unsafe-type-assertion': 'warn',
  'typescript/no-explicit-any': 'error',
  'typescript/no-non-null-assertion': 'warn',
  'no-console': 'warn',
  'typescript/switch-exhaustiveness-check': 'warn',
  'no-shadow': 'warn',
  'require-await': 'off',
  'import/no-default-export': 'off',
  'oxc/no-barrel-file': 'off',
  'no-param-reassign': 'off',
  'import/no-unassigned-import': 'off',
}

/**
 * Workflow files, where `for...of` with `workflow.do` is the DSL's durable
 * sequential fanout, so `no-await-in-loop` is off. (A `pikkuWorkflowFunc` in a
 * `*.functions.ts` file is not covered: use an inline disable there.)
 */
export const LINT_WORKFLOW_FILES = ['**/*.workflow.ts']

/**
 * Test files, where `describe` / `test` / `it` return promises nobody awaits.
 * The one place the strict preset lets `typescript/no-floating-promises` be off.
 */
export const LINT_STRICT_TEST_FILES = [
  '**/*.assert.ts',
  '**/*.verify.ts',
  ...LINT_TEST_FILES,
]

/** The `overrides` entries the strict preset writes. */
export const strictOverrides = (): Array<{
  files: string[]
  rules: Record<string, string>
}> => [
  { files: [...LINT_WORKFLOW_FILES], rules: { 'no-await-in-loop': 'off' } },
  {
    files: [...LINT_STRICT_TEST_FILES],
    rules: { 'typescript/no-floating-promises': 'off' },
  },
]

/** Whether an override with these files is the test-file exemption of the strict preset. */
export const isStrictTestOverride = (files: unknown): boolean =>
  Array.isArray(files) &&
  files.length > 0 &&
  files.every((f) => LINT_STRICT_TEST_FILES.includes(f))

export const isStrict = (lint: unknown): boolean =>
  (lint as Record<string, unknown> | undefined)?.strict === true

export const policyLevels = (lint: unknown): PolicyLevels => {
  const levelOfKey = (
    key: PolicyKey,
    fallback: PolicyLevel = 'error'
  ): PolicyLevel => {
    const v = (lint as Record<string, unknown> | undefined)?.[key]
    if (v === undefined) return fallback
    return v === 'off' || v === 'warn' ? v : 'error'
  }
  return {
    enforceContentService: levelOfKey('enforceContentService'),
    enforceVariablesService: levelOfKey('enforceVariablesService'),
    enforceSupervisor: levelOfKey('enforceSupervisor'),
    enforceCliCommands: levelOfKey('enforceCliCommands'),
    enforceThrowingQueries: levelOfKey('enforceThrowingQueries'),
    enforceCardState: levelOfKey('enforceCardState'),
    enforceTypedErrors: levelOfKey('enforceTypedErrors'),
    enforcePermissionGate: levelOfKey('enforcePermissionGate'),
    enforceNoSessionGuard: levelOfKey('enforceNoSessionGuard'),
    enforceFunctionStyle: levelOfKey('enforceFunctionStyle'),
    enforceBlocks: levelOfKey('enforceBlocks'),
    // the design panel edits the classes on an element, so apps still have them
    enforceBlockLook: levelOfKey('enforceBlockLook', 'warn'),
  }
}

/**
 * The rules the active policies add. A rule several policies share is written
 * once: their `no-restricted-imports` paths and `no-restricted-properties`
 * entries are concatenated, and it takes the strictest of their levels.
 */
export const activePolicyRules = (
  levels: PolicyLevels
): Record<string, unknown> => {
  const merged: Record<string, { level: PolicyLevel; options: unknown[] }> = {}
  for (const key of Object.keys(LINT_POLICY_RULES) as PolicyKey[]) {
    if (levels[key] === 'off') continue
    for (const [rule, value] of Object.entries(LINT_POLICY_RULES[key].rules)) {
      const options = Array.isArray(value) ? value.slice(1) : []
      const entry = merged[rule]
      if (!entry) {
        merged[rule] = { level: levels[key], options: structuredClone(options) }
        continue
      }
      if (levels[key] === 'error') entry.level = 'error'
      if (rule === 'no-restricted-imports') {
        const into = entry.options[0] as { paths: unknown[] }
        into.paths.push(...(options[0] as { paths: unknown[] }).paths)
      } else if (rule === 'no-restricted-properties') {
        const seen = new Set(
          (entry.options as RestrictedProperty[]).map(
            (o) => `${o.object}.${o.property}`
          )
        )
        for (const o of options as RestrictedProperty[]) {
          if (!seen.has(`${o.object}.${o.property}`)) {
            entry.options.push(structuredClone(o))
            seen.add(`${o.object}.${o.property}`)
          }
        }
      }
    }
  }
  return Object.fromEntries(
    Object.entries(merged).map(([rule, { level, options }]) => [
      rule,
      options.length > 0 ? [level, ...options] : level,
    ])
  )
}

/** The entries of `no-restricted-imports` (flat, or nested as `--print-config` prints it). */
export const restrictedPaths = (value: unknown): RestrictedPath[] => {
  const out: RestrictedPath[] = []
  if (!Array.isArray(value)) return out
  for (const o of value.slice(1).flat()) {
    if (typeof o === 'string') out.push({ name: o })
    const paths = (o as { paths?: unknown } | null)?.paths
    if (!Array.isArray(paths)) continue
    for (const p of paths) {
      if (typeof p === 'string') out.push({ name: p })
      else if (typeof (p as { name?: unknown })?.name === 'string') {
        const { name, importNames } = p as RestrictedPath
        out.push({
          name,
          ...(Array.isArray(importNames) ? { importNames } : {}),
        })
      }
    }
  }
  return out
}

const pathLabel = (p: RestrictedPath) =>
  p.importNames ? `${p.name} (${p.importNames.join(', ')})` : p.name

/** What `wanted` restricts that `value` does not: a whole module, or the named exports of one. */
export const missingRestrictedPaths = (
  value: unknown,
  wanted: unknown
): RestrictedPath[] => {
  const have = restrictedPaths(value)
  return restrictedPaths(wanted).filter(
    (w) =>
      !have.some(
        (h) =>
          h.name === w.name &&
          (!h.importNames ||
            (!!w.importNames &&
              w.importNames.every((n) => h.importNames!.includes(n))))
      )
  )
}

export const restrictedPropertiesOf = (
  value: unknown
): RestrictedProperty[] => {
  if (!Array.isArray(value)) return []
  return value
    .slice(1)
    .flat()
    .filter(
      (o): o is RestrictedProperty =>
        typeof (o as RestrictedProperty | null)?.object === 'string' &&
        typeof (o as RestrictedProperty).property === 'string'
    )
}

export const missingRestrictedProperties = (
  value: unknown,
  wanted: unknown
): RestrictedProperty[] => {
  const have = restrictedPropertiesOf(value)
  return restrictedPropertiesOf(wanted).filter(
    (w) => !have.some((h) => h.object === w.object && h.property === w.property)
  )
}

/** Every `no-restricted-imports` / `no-restricted-properties` entry of `wanted` that `value` lacks, as labels. */
export const missingPolicyEntries = (
  rule: string,
  value: unknown,
  wanted: unknown
): string[] =>
  rule === 'no-restricted-imports'
    ? missingRestrictedPaths(value, wanted).map(pathLabel)
    : rule === 'no-restricted-properties'
      ? missingRestrictedProperties(value, wanted).map(
          (p) => `${p.object}.${p.property}`
        )
      : []

/** `no-empty` -> `lint-no-empty`, the id a diagnostic of that rule is reported under. */
const findingIdOf = (rule: string) =>
  `lint-${rule.replace(/[^a-zA-Z0-9]+/g, '-')}`

/** Findings shown individually; the rest are counted in one summary. */
export const LINT_MAX_FINDINGS = 50

export const LINT_DEFAULT_TIMEOUT_SECONDS = 300

/**
 * Generated output the run never reports on. `--ignore-pattern` is additive to
 * the app's own `ignorePatterns`.
 */
const IGNORE_PATTERNS = [
  '**/*.gen.ts',
  '**/*.gen.tsx',
  '**/.pikku/**',
  '**/node_modules/**',
  '**/dist/**',
]

export type ExecResult = {
  code: number | null
  stdout: string
  stderr: string
  timedOut: boolean
  /** Set when the binary could not be started at all. */
  spawnError?: string
}

export type LintExec = (
  file: string,
  args: string[],
  opts: { cwd: string; timeoutMs: number }
) => Promise<ExecResult>

export const defaultExec: LintExec = (file, args, { cwd, timeoutMs }) =>
  new Promise((done) => {
    execFile(
      file,
      args,
      {
        cwd,
        timeout: timeoutMs,
        killSignal: 'SIGKILL',
        maxBuffer: 512 * 1024 * 1024,
        // eslint-disable-next-line node/no-process-env -- the process environment is handed on as-is (child process or injectable env default)
        env: { ...process.env, NO_COLOR: '1', BUN_BE_BUN: '1' },
      },
      (error, stdout, stderr) => {
        const e = error as
          (NodeJS.ErrnoException & { killed?: boolean; code?: unknown }) | null
        if (e && typeof e.code === 'string') {
          done({
            code: null,
            stdout,
            stderr,
            timedOut: false,
            spawnError: e.message,
          })
          return
        }
        done({
          code: e ? ((e.code as number | undefined) ?? 1) : 0,
          stdout,
          stderr,
          timedOut: !!e?.killed,
        })
      }
    )
  })

type PikkuConfigShape = {
  rootDir?: unknown
  base?: unknown
  outDir?: unknown
  scaffold?: Record<string, unknown>
  lint?: Record<string, unknown>
  validate?: {
    rules?: Record<string, unknown>
    lint?: { timeoutSeconds?: unknown }
  }
}

type PackageJson = {
  scripts?: Record<string, unknown>
  workspaces?: unknown
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
}

const readJson = async <T>(path: string): Promise<T | null> => {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T
  } catch {
    return null
  }
}

const stringOrUndefined = (v: unknown): string | undefined =>
  typeof v === 'string' && v.length > 0 ? v : undefined

/** `dir`, then each ancestor up to the filesystem root. */
const ancestors = (dir: string): string[] => {
  const out: string[] = []
  let current = resolve(dir)
  while (true) {
    out.push(current)
    const parent = dirname(current)
    if (parent === current) return out
    current = parent
  }
}

export type Project = {
  root: string
  config: PikkuConfigShape
  /** Directory `rootDir` resolves to; every config path is relative to it. */
  configRoot: string
  srcDirs: string[]
  scaffoldDir: string
  outDir: string | undefined
  /** package.json files that can declare or script the linter for this app. */
  packages: Array<{ dir: string; pkg: PackageJson }>
  /** The workspace root, where a new devDependency belongs. */
  installDir: string
}

export const loadProject = async (root: string): Promise<Project | null> => {
  const config = await readJson<PikkuConfigShape>(
    join(root, 'pikku.config.json')
  )
  if (!config) return null
  const configRoot = stringOrUndefined(config.rootDir)
    ? resolve(root, config.rootDir as string)
    : root
  const abs = (p: string) => (isAbsolute(p) ? p : resolve(configRoot, p))
  // Linting a directory covers the directories inside it.
  const allDirs = projectSourceDirs(configRoot).map(abs)
  const srcDirs = allDirs.filter(
    (d) =>
      !allDirs.some(
        (o) =>
          o !== d && relative(o, d) !== '' && !relative(o, d).startsWith('..')
      )
  )
  const scaffold = (config.scaffold ?? {}) as Record<string, unknown>
  const scaffoldDir = abs(
    stringOrUndefined(scaffold.pikkuDir) ?? defaultScaffoldDir(configRoot)
  )

  // Every package.json that could carry the dependency or the lint script: the
  // functions package that owns each source directory, then the app root and
  // whatever workspace root sits above it.
  const packageDirs: string[] = []
  const addPackageDir = (dir: string) => {
    if (existsSync(join(dir, 'package.json')) && !packageDirs.includes(dir)) {
      packageDirs.push(dir)
    }
  }
  for (const src of srcDirs) {
    for (const dir of ancestors(src)) {
      if (existsSync(join(dir, 'package.json'))) {
        addPackageDir(dir)
        break
      }
    }
  }
  for (const dir of ancestors(configRoot)) addPackageDir(dir)

  const packages: Project['packages'] = []
  for (const dir of packageDirs) {
    const pkg = await readJson<PackageJson>(join(dir, 'package.json'))
    if (pkg) packages.push({ dir, pkg })
  }
  const installDir =
    packages.find(
      (p) => p.pkg.workspaces && ancestors(configRoot).includes(p.dir)
    )?.dir ?? configRoot

  return {
    root,
    config,
    configRoot,
    srcDirs,
    scaffoldDir,
    outDir: stringOrUndefined(config.outDir)
      ? abs(config.outDir as string)
      : undefined,
    packages,
    installDir,
  }
}

/** `bun lint`, run by the Bun running this CLI, or by the one on PATH. */
export const linterFile = (): string =>
  process.versions.bun ? process.execPath : 'bun'

/** `--no-script` keeps Bun from running the app's own `lint` script instead. */
export const LINT_ARGS = ['lint', '--no-script']

const LINT_SHOWN = `bun ${LINT_ARGS.join(' ')}`

/** A script that runs the linter. */
export const LINT_COMMAND = /\bbun lint\b/

export const LINT_CONFIG_FILE = 'bunfig.toml'

/**
 * Files that make `bun lint` ignore the `[lint]` rules of bunfig.toml, so an app
 * that has one is not linted by what these checks read.
 */
const OVERRIDING_FILES = [
  '.oxlintrc.json',
  '.oxlintrc.jsonc',
  'oxlint.config.ts',
  'eslint.config.js',
  'eslint.config.mjs',
  'eslint.config.cjs',
  'eslint.config.ts',
  '.eslintrc',
  '.eslintrc.js',
  '.eslintrc.cjs',
  '.eslintrc.json',
  '.eslintrc.yml',
]

/** The config files and the `oxlint` dependency that override bunfig.toml. */
export const overridingLintConfig = (project: Project): string[] => {
  const files = ancestors(project.configRoot).flatMap((dir) =>
    OVERRIDING_FILES.map((name) => join(dir, name)).filter((f) => existsSync(f))
  )
  const manifests = project.packages
    .filter(({ pkg }) =>
      [pkg.dependencies, pkg.devDependencies, pkg.optionalDependencies].some(
        (deps) => deps && 'oxlint' in deps
      )
    )
    .map(({ dir }) => join(dir, 'package.json'))
  return [...files, ...manifests]
}

export type LintSection = {
  plugins?: unknown
  typeAware?: unknown
  categories?: unknown
  rules?: Record<string, unknown>
  overrides?: Array<{
    files?: string[]
    rules?: Record<string, unknown> | null
  }>
}

export type LintConfig = {
  dir: string
  file: string
  lint: LintSection
  /** Set when the file could not be parsed. */
  error?: string
}

/** The nearest bunfig.toml with a `[lint]` section, which is the one Bun reads. */
export const findLintConfig = (project: Project): LintConfig | undefined => {
  for (const dir of ancestors(project.configRoot)) {
    const file = join(dir, LINT_CONFIG_FILE)
    if (!existsSync(file)) continue
    const text = readFileSync(file, 'utf8')
    try {
      const { lint } = parseToml(text) as { lint?: LintSection }
      if (lint) return { dir, file, lint }
    } catch (e) {
      return { dir, file, lint: {}, error: (e as Error).message.split('\n')[0] }
    }
  }
  return undefined
}

/**
 * The rules of `--print-config` under the names a config writes. Bun prints
 * `@typescript-eslint/x` and `n/x`, and keeps the rule a TypeScript one extends
 * beside it, so the stricter of the two is the one in force.
 */
export const canonicalRules = (
  rules: Record<string, unknown>
): Record<string, unknown> => {
  const out: Record<string, unknown> = {}
  const rank = (v: unknown) =>
    ['off', 'warn', 'error'].indexOf(levelOf(v) ?? '')
  const put = (name: string, value: unknown) => {
    if (out[name] === undefined || rank(value) > rank(out[name])) {
      out[name] = value
    }
  }
  for (const [name, value] of Object.entries(rules)) {
    put(canonicalRule(name), value)
  }
  for (const [name, value] of Object.entries(out)) {
    const base = name.startsWith('typescript/') ? name.slice(11) : undefined
    if (base && base in out) put(base, value)
  }
  return out
}

export const canonicalRule = (name: string): string =>
  name
    .replace(
      /^@typescript-eslint\/no-restricted-imports$/,
      'no-restricted-imports'
    )
    .replace(/^@typescript-eslint\//, 'typescript/')
    .replace(/^n\//, 'node/')

export type PackageManager = 'bun' | 'pnpm' | 'yarn' | 'npm'

/** The package manager the lockfile at the install directory belongs to; bun when there is none. */
export const detectPackageManager = (installDir: string): PackageManager => {
  const has = (f: string) => existsSync(join(installDir, f))
  if (has('bun.lock') || has('bun.lockb')) return 'bun'
  if (has('pnpm-lock.yaml')) return 'pnpm'
  if (has('yarn.lock')) return 'yarn'
  if (has('package-lock.json')) return 'npm'
  return 'bun'
}

const ENABLE_HINT = 'Run `pikku enable lint`'

const rel = (root: string, p: string): string => relative(root, p) || '.'

const CONFIG_SNIPPET = stringifyToml({
  lint: {
    typeAware: true,
    rules: Object.fromEntries(LINT_REQUIRED_RULES.map((r) => [r, 'error'])),
  },
}).trim()

const NO_VOID = [
  'Do NOT "fix" a report by writing `void verify(...)` (or `--fix-dangerously`): that only silences the rule while the promise is still never awaited.',
  'Await the call, or await it and check the result: `if (!(await verify(sig))) reject()`.',
].join('\n')

const NO_EMPTY_CATCH = [
  'Do NOT "fix" an empty catch by adding a comment and nothing else unless the failure is genuinely safe to ignore.',
  'Rethrow it, log it with context, or return something the caller can act on.',
].join('\n')

const NO_TS_COMMENT = [
  'Fix the type error rather than hiding it.',
  'When a line genuinely cannot type-check (a wrong upstream type), use `// @ts-expect-error -- reason`: it fails once the error is gone, which `@ts-ignore` never does.',
].join('\n')

const NO_ANY = [
  'Use the real type, a generic, or `unknown` narrowed where it is read.',
  'Do NOT "fix" it with `as never`, `as unknown as T` or a disable comment: that hides the same hole.',
].join('\n')

/** What these checks read of the config Bun resolves. */
type ResolvedConfig = LintSection

const levelOf = (value: unknown): string | undefined => {
  const v = Array.isArray(value) ? value[0] : value
  if (typeof v === 'number') return ['off', 'warn', 'error'][v]
  return typeof v === 'string' ? v : undefined
}
export const isError = (value: unknown) => {
  const level = levelOf(value)
  return level === 'error'
}

const optionsDisableCoverage = (rule: RequiredRule, value: unknown): string[] =>
  defeatingOptionsIn(rule, value).map(
    ({ holder, defeat }) =>
      `"${defeat.option}" is ${JSON.stringify(holder[defeat.option])}, so ${defeat.consequence}`
  )

const DEFEATING_HINT = Object.entries(DEFEATING_OPTIONS)
  .flatMap(([rule, defeats]) =>
    defeats.map((d) => `"${d.option}" (${d.consequence}) on ${rule}`)
  )
  .join(', ')

/**
 * Check 1 — `bun lint` is configured for the rules that matter.
 *
 * Reports `lint-config-overridden`, `lint-config-missing`, `lint-rule-missing`
 * and `lint-type-aware-off`. The levels come from `bun lint --print-config`, so
 * categories, plugins and rule aliases are whatever Bun decides; `overrides` and
 * `typeAware` come from bunfig.toml. When Bun cannot be asked, the rules are
 * reported missing: a check that cannot prove them on does not pass them.
 */
export const runLintSetupChecks = async (
  root: string,
  exec: LintExec = defaultExec,
  platform = false
): Promise<ValidateFinding[]> => {
  const project = await loadProject(root)
  if (!project) return []
  const findings: ValidateFinding[] = []

  const overriding = overridingLintConfig(project)
  if (overriding.length > 0) {
    findings.push({
      id: 'lint-config-overridden',
      severity: 'error',
      message: `${overriding.map((f) => rel(root, f)).join(', ')} ${overriding.length === 1 ? 'makes' : 'make'} \`bun lint\` ignore the rules in bunfig.toml`,
      path: overriding[0]!,
      fixHint: [
        'Delete the oxlint and ESLint config files and the "oxlint" dependency, and keep the settings in the [lint] section of bunfig.toml.',
        ENABLE_HINT,
      ].join('\n'),
    })
  }

  const config = findLintConfig(project)
  if (!config) {
    findings.push({
      id: 'lint-config-missing',
      severity: 'error',
      message: `no bunfig.toml with a [lint] section at or above ${rel(root, project.configRoot)} — the type-aware promise rules are not enabled`,
      path: join(project.configRoot, LINT_CONFIG_FILE),
      fixHint: [
        `Add to ${rel(root, join(project.installDir, LINT_CONFIG_FILE))} at least:`,
        CONFIG_SNIPPET,
        ENABLE_HINT,
      ].join('\n'),
    })
  }

  let resolved: ResolvedConfig | undefined
  let resolveError = config?.error
  if (config && !config.error) {
    const probe = join(
      project.srcDirs[0] ?? project.configRoot,
      'pikku-lint-probe.ts'
    )
    const result = await exec(
      linterFile(),
      [...LINT_ARGS, '--print-config', relative(config.dir, probe)],
      { cwd: config.dir, timeoutMs: 60_000 }
    )
    try {
      const printed = parseFirstJson(result.stdout) as {
        rules: Record<string, unknown>
      }
      resolved = { ...config.lint, rules: canonicalRules(printed.rules) }
    } catch {
      resolveError = (
        result.spawnError ||
        result.stderr ||
        result.stdout ||
        'no output'
      ).trim()
    }
  }

  const strict = isStrict(project.config.lint)
  if (config && resolved && (!platform || strict)) {
    const missing: string[] = []
    const reasons: string[] = []
    for (const rule of LINT_REQUIRED_RULES) {
      const value = resolved.rules?.[rule]
      if (!isError(value)) {
        missing.push(rule)
        reasons.push(
          `${rule}: ${levelOf(value) ? `set to "${levelOf(value)}"` : 'not enabled'}, it must be "error"`
        )
      } else {
        for (const why of optionsDisableCoverage(rule, value)) {
          missing.push(rule)
          reasons.push(`${rule}: ${why}`)
        }
      }
      for (const override of resolved.overrides ?? []) {
        const level = override.rules?.[rule]
        if (
          strict &&
          rule === 'typescript/no-floating-promises' &&
          isStrictTestOverride(override.files)
        ) {
          continue
        }
        const files = JSON.stringify(override.files ?? [])
        if (level !== undefined && !isError(level)) {
          missing.push(rule)
          reasons.push(
            `${rule}: an override for ${files} sets it to "${levelOf(level)}"`
          )
        }
        for (const why of optionsDisableCoverage(rule, level)) {
          missing.push(rule)
          reasons.push(`${rule}: in an override for ${files}, ${why}`)
        }
      }
    }
    if (reasons.length > 0) {
      findings.push({
        id: 'lint-rule-missing',
        severity: 'error',
        message: `${rel(root, config.file)} does not enforce ${[...new Set(missing)].join(' and ')} at "error" — ${reasons.join('; ')}. Without them a forgotten \`await\` on an async helper (\`if (!verify(sig))\`), an empty \`catch {}\`, a \`@ts-ignore\`, a blanket \`eslint-disable\` or an \`any\` is not caught`,
        path: config.file,
        fixHint: [
          `In ${rel(root, config.file)} make sure these are set:`,
          CONFIG_SNIPPET,
          `Remove any "overrides" entry that sets these rules to "off" or "warn" (test files included), and remove these options: ${DEFEATING_HINT}.`,
          ENABLE_HINT,
        ].join('\n'),
      })
    }

    // type-aware mode: the config option, or the app's own lint script
    const scripts = project.packages.flatMap(({ pkg }) =>
      Object.values(pkg.scripts ?? {}).filter(
        (s): s is string => typeof s === 'string'
      )
    )
    const scriptTypeAware = scripts.some(
      (s) => LINT_COMMAND.test(s) && s.includes('--type-aware')
    )
    if (resolved.typeAware !== true && !scriptTypeAware) {
      findings.push({
        id: 'lint-type-aware-off',
        severity: 'error',
        message: `bun lint is not type-aware for this app — typescript/no-misused-promises and typescript/no-floating-promises need type information and are silently skipped without it`,
        path: config.file,
        fixHint: [
          `Set "typeAware = true" under [lint] in ${rel(root, config.file)}.`,
          ENABLE_HINT,
        ].join('\n'),
      })
    }
    findings.push(
      ...policyFindings(
        root,
        config.file,
        resolved,
        policyLevels(project.config.lint)
      )
    )
    if (strict) findings.push(...strictFindings(root, config.file, resolved))
  } else if (config && resolveError !== undefined) {
    findings.push({
      id: 'lint-rule-missing',
      severity: 'error',
      message: `could not resolve the lint config ${rel(root, config.file)}, so ${LINT_REQUIRED_RULES.join(' and ')} cannot be shown to be on: ${resolveError.split('\n')[0]}`,
      path: config.file,
      fixHint: [
        `Run \`${LINT_SHOWN} --print-config src/index.ts\` in ${rel(root, config.dir)} and fix what it reports.`,
        `A "plugins" entry that cannot be resolved also stops it: ${LINT_PIKKU_PLUGIN} needs @pikku/cli in the app's devDependencies.`,
        'The resolved config must enable, at "error":',
        CONFIG_SNIPPET,
      ].join('\n'),
    })
  }

  return applyRuleSeverity(findings, project.config.validate?.rules)
}

const atLeast = (value: unknown, level: PolicyLevel): boolean => {
  const actual = levelOf(value)
  if (level === 'warn') return actual === 'warn' || isError(value)
  return isError(value)
}

/**
 * One finding per `lint` key whose lint rules are not on at the key's level:
 * `lint-enforce-content-service` and `lint-enforce-variables-service`, at
 * that level. `overrides` are not inspected, so a per-file exemption stands.
 */
const policyFindings = (
  root: string,
  configFile: string,
  resolved: ResolvedConfig,
  levels: PolicyLevels
): ValidateFinding[] => {
  const findings: ValidateFinding[] = []
  for (const key of Object.keys(LINT_POLICY_RULES) as PolicyKey[]) {
    const level = levels[key]
    if (level === 'off') continue
    const policy = LINT_POLICY_RULES[key]
    const reasons: string[] = []
    for (const [rule, wanted] of Object.entries(policy.rules)) {
      const value = resolved.rules?.[rule]
      if (!atLeast(value, level)) {
        reasons.push(
          `${rule}: ${levelOf(value) ? `set to "${levelOf(value)}"` : 'not enabled'}, it must be at least "${level}"`
        )
        continue
      }
      const missing = missingPolicyEntries(rule, value, wanted)
      if (missing.length > 0)
        reasons.push(`${rule}: does not restrict ${missing.join(', ')}`)
    }
    if (reasons.length === 0) continue
    findings.push({
      id: `lint-${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`,
      severity: level,
      message: `lint.${key} is "${level}" but ${rel(root, configFile)} does not enforce it — ${reasons.join('; ')}. Code that should go through ${policy.use} is not caught`,
      path: configFile,
      fixHint: [
        `In ${rel(root, configFile)} make sure these are set (an "overrides" entry may switch them off for specific files):`,
        stringifyToml({
          lint: {
            ...(Object.keys(policy.rules).some((r) => pluginOf(r) === 'pikku')
              ? { plugins: [LINT_PIKKU_PLUGIN] }
              : {}),
            rules: policy.rules,
          },
        }).trim(),
        `Or set "lint": { "${key}": "off" } in pikku.config.json.`,
        ENABLE_HINT,
      ].join('\n'),
    })
  }
  return findings
}

/**
 * `lint-strict` when `lint.strict` is true and the resolved config lacks a
 * strict rule at its level (`error` needs error, `warn` needs warn or error).
 * Rules the preset sets to `off`, and
 * `overrides`, are not inspected: a workflow or test exemption stands.
 */
export const strictFindings = (
  root: string,
  configFile: string,
  resolved: ResolvedConfig
): ValidateFinding[] => {
  const reasons: string[] = []
  for (const [rule, level] of Object.entries(LINT_STRICT_RULES)) {
    if (level === 'off') continue
    const value = resolved.rules?.[rule]
    if (!atLeast(value, level)) {
      reasons.push(
        `${rule}: ${levelOf(value) ? `set to "${levelOf(value)}"` : 'not enabled'}, it must be at least "${level}"`
      )
    }
  }
  if (reasons.length === 0) return []
  return [
    {
      id: 'lint-strict',
      severity: 'error',
      message: `lint.strict is true but ${rel(root, configFile)} does not enforce the strict preset — ${reasons.join('; ')}`,
      path: configFile,
      fixHint: [
        'Run `pikku enable lint --strict` to merge the preset, or set "lint": { "strict": false } in pikku.config.json.',
        `The preset sets, in ${rel(root, configFile)}:`,
        stringifyToml({ lint: { rules: LINT_STRICT_RULES } }).trim(),
      ].join('\n'),
    },
  ]
}

type LintReport = Array<{
  filePath: string
  messages: Array<{
    ruleId: string | null
    severity: number
    message: string
    line?: number
    column?: number
  }>
}>

/** The first JSON value in the output; Bun may print a note after it. */
const parseFirstJson = (text: string): unknown => {
  const start = text.search(/[[{]/)
  const open = text[start]
  const end = text.lastIndexOf(open === '[' ? ']' : '}')
  return JSON.parse(text.slice(start, end + 1))
}

/** The CLI args of the run. Read-only by construction: no `--fix*` flag exists here. */
export const lintRunArgs = (
  project: Pick<Project, 'srcDirs' | 'scaffoldDir' | 'outDir'>,
  cwd: string
): string[] => {
  const ignore = [...IGNORE_PATTERNS]
  for (const dir of [project.scaffoldDir, project.outDir]) {
    if (!dir) continue
    const r = relative(cwd, dir)
    if (r && !r.startsWith('..') && !isAbsolute(r)) ignore.push(`${r}/**`)
  }
  return [
    '--type-aware',
    '--format',
    'json',
    '--no-error-on-unmatched-pattern',
    ...ignore.flatMap((p) => ['--ignore-pattern', p]),
    // Relative to cwd where possible: the linter compares paths against its own
    // (symlink-resolved) working directory, and an absolute path through a
    // symlink (/var -> /private/var) breaks it.
    ...project.srcDirs.map((dir) => {
      const r = relative(cwd, dir) || '.'
      return !r.startsWith('..') && !isAbsolute(r) ? r : dir
    }),
  ]
}

const rank = (f: ValidateFinding, required: Set<string>): number =>
  (f.severity === 'error' ? 0 : f.severity === 'warn' ? 2 : 4) +
  (required.has(f.id) ? 0 : 1)

/**
 * Check 2 — run `bun lint`, type-aware, over the project's source directories.
 *
 * Generated output is excluded, and no fix flag is ever passed: `--fix` leaves
 * the promise rules alone and a suggested fix rewrites a bare `verify(sig)` to
 * `void verify(sig)`, silencing the bug instead of fixing it.
 *
 * Each diagnostic becomes a finding `lint-<plugin>-<rule>` at the severity the
 * linter gave it, capped at LINT_MAX_FINDINGS plus one summary.
 * `validate.rules["lint-run"] = "off"` skips the run;
 * `validate.lint.timeoutSeconds` bounds it.
 */
export const runLintRun = async (
  root: string,
  exec: LintExec = defaultExec
): Promise<ValidateFinding[]> => {
  const project = await loadProject(root)
  if (!project) return []
  const rules = project.config.validate?.rules
  if (rules?.['lint-run'] === 'off') return []

  const pkgPath = join(project.installDir, 'package.json')
  const srcDirs = project.srcDirs.filter((d) => existsSync(d))
  if (srcDirs.length === 0) {
    return applyRuleSeverity(
      [
        {
          id: 'lint-run-skipped',
          severity: 'info',
          message: 'bun lint was not run: no source directories exist on disk',
          path: pkgPath,
          fixHint: 'Check the base and rootDir in pikku.config.json.',
        },
      ],
      rules
    )
  }

  const cwd = findLintConfig(project)?.dir ?? project.configRoot
  const timeoutSeconds =
    typeof project.config.validate?.lint?.timeoutSeconds === 'number' &&
    project.config.validate.lint.timeoutSeconds > 0
      ? project.config.validate.lint.timeoutSeconds
      : LINT_DEFAULT_TIMEOUT_SECONDS
  const args = lintRunArgs({ ...project, srcDirs }, cwd)
  const command = `${LINT_SHOWN} ${args.join(' ')}`

  const result = await exec(linterFile(), [...LINT_ARGS, ...args], {
    cwd,
    timeoutMs: timeoutSeconds * 1000,
  })

  const failed = (message: string, hint: string): ValidateFinding[] =>
    applyRuleSeverity(
      [
        {
          id: 'lint-run-failed',
          severity: 'error',
          message,
          path: pkgPath,
          fixHint: hint,
        },
      ],
      rules
    )

  if (result.timedOut) {
    return failed(
      `bun lint did not finish within ${timeoutSeconds}s and was stopped`,
      `Raise "validate": { "lint": { "timeoutSeconds": N } } in pikku.config.json, or reproduce with: (cd ${rel(root, cwd)} && ${command})`
    )
  }

  let report: LintReport
  try {
    report = parseFirstJson(result.stdout) as LintReport
    if (!Array.isArray(report)) throw new Error('not a report')
  } catch {
    const detail = (
      result.spawnError ||
      result.stderr ||
      result.stdout ||
      `exit code ${result.code}`
    ).trim()
    return failed(
      `bun lint failed without producing a report (exit ${result.code}): ${detail.split('\n').slice(0, 5).join(' | ')}`,
      `Reproduce with: (cd ${rel(root, cwd)} && ${command})`
    )
  }

  const required = new Set(LINT_REQUIRED_RULES.map(findingIdOf))
  const diagnostics = report.flatMap(({ filePath, messages }) =>
    messages.map((m) => ({ ...m, file: filePath }))
  )
  // Bun reports resolved paths, so they are read against a resolved root.
  const realRoot = await realpath(root)
  const all: ValidateFinding[] = diagnostics.map((d) => {
    const rule = d.ruleId ? canonicalRule(d.ruleId) : undefined
    const file = d.file.startsWith(`${realRoot}/`)
      ? join(root, d.file.slice(realRoot.length + 1))
      : d.file
    const where = d.line
      ? `${rel(root, file)}:${d.line}:${d.column}`
      : rel(root, file)
    const id = rule ? findingIdOf(rule) : 'lint-diagnostic'
    const hints: string[] = []
    if (rule === 'typescript/no-floating-promises') hints.push(NO_VOID)
    if (rule === 'typescript/no-misused-promises') {
      hints.push(
        'A Promise is truthy: await it before branching on it, e.g. `if (!(await verify(sig)))`.'
      )
    }
    if (rule === 'no-empty') hints.push(NO_EMPTY_CATCH)
    if (rule === 'typescript/ban-ts-comment') hints.push(NO_TS_COMMENT)
    if (rule === 'typescript/no-explicit-any') hints.push(NO_ANY)
    if (rule === 'unicorn/no-abusive-eslint-disable') {
      hints.push(
        'Name the rule and say why: `// eslint-disable-next-line <rule> -- reason`. A disable that names no rule switches off every rule, the required ones included.'
      )
    }
    if (rule === 'no-await-in-loop') {
      hints.push(
        'Run independent work concurrently with `mapConcurrent(items, fn, { concurrency })` from @pikku/core, or keep the sequence and say why: `// eslint-disable-next-line no-await-in-loop -- reason`. In a workflow, `for...of` with `workflow.do` is fine (`*.workflow.ts` files are exempt).'
      )
    }
    if (
      rule === 'no-restricted-imports' ||
      rule === 'typescript/no-require-imports'
    ) {
      hints.push(
        `Read and write files through ${LINT_POLICY_RULES.enforceContentService.use}. For a file that genuinely needs the disk, switch the rule off for it in an "overrides" entry, or set "lint": { "enforceContentService": "off" } in pikku.config.json.`
      )
    }
    if (rule === 'node/no-process-env') {
      hints.push(
        `Read configuration through ${LINT_POLICY_RULES.enforceVariablesService.use}. For bootstrap code that genuinely needs the environment, switch the rule off for it in an "overrides" entry, or set "lint": { "enforceVariablesService": "off" } in pikku.config.json.`
      )
    }
    return {
      id,
      severity: d.severity === 2 ? 'error' : 'warn',
      message: `${where} ${d.message} (${rule ?? 'bun lint'})`,
      path: file,
      fixHint:
        hints.join('\n') || `Run \`bun lint --explain ${rule}\` for the rule.`,
    }
  })
  const findings = applyRuleSeverity(all, rules)
  findings.sort((a, b) => rank(a, required) - rank(b, required))

  const shown = findings.slice(0, LINT_MAX_FINDINGS)
  const hidden = findings.slice(LINT_MAX_FINDINGS)
  if (hidden.length > 0) {
    const errors = hidden.filter((f) => f.severity === 'error').length
    shown.push({
      id: 'lint-more-findings',
      severity: 'info',
      message: `${hidden.length} more lint finding${hidden.length === 1 ? '' : 's'} not shown (${errors} error${errors === 1 ? '' : 's'}, ${hidden.length - errors} other) — the first ${LINT_MAX_FINDINGS} are listed, errors first`,
      path: pkgPath,
      fixHint: `List them all with: (cd ${rel(root, cwd)} && ${command})`,
    })
  }

  if (report.length === 0) {
    shown.push(
      ...applyRuleSeverity(
        [
          {
            id: 'lint-no-files-linted',
            severity: 'warn',
            message: `bun lint linted 0 files under ${srcDirs.map((d) => rel(root, d)).join(', ')} — an ignorePatterns entry or an unmatched path is hiding the app source, so nothing was checked`,
            path: pkgPath,
            fixHint:
              'Check "ignorePatterns" in bunfig.toml and the base in pikku.config.json.',
          },
        ],
        rules
      )
    )
  }
  return shown
}
