import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import { z } from 'zod'
import {
  defeatingOptionsIn,
  OXLINT_CONFIG_FILES,
  OXLINT_REQUIRED_PLUGINS,
  OXLINT_EXEMPT_FILES,
  OXLINT_LIBRARY_FILES,
  OXLINT_LIBRARY_RULES,
  OXLINT_STRICT_PLUGINS,
  OXLINT_STRICT_RULES,
  isStrict,
  isStrictTestOverride,
  strictOverrides,
  activePolicyRules,
  policyJsPlugins,
  policyPluginRules,
  OXLINT_PIKKU_PLUGIN,
  OXLINT_POLICY_RULES,
  missingPolicyEntries,
  policyLevels,
  type PolicyLevels,
  type PolicyKey,
  type RestrictedProperty,
  OXLINT_REQUIRED_RULES,
  detectPackageManager,
  findOxlintConfig,
  isError,
  loadProject,
  locateOxlint,
  runOxlintRun,
  runOxlintSetupChecks,
  LINT_COMMAND,
  bunLinter,
  type Linter,
  type OxlintExec,
  type PackageManager,
} from './oxlint-checks.js'

/**
 * Versions `pikku enable oxlint` installs. oxlint 1.86.0 declares the peer
 * `oxlint-tsgolint >=7.0.2003` (`npm view oxlint@1.86.0 peerDependencies`), so
 * the two ranges are chosen together; bump them together.
 */
export const OXLINT_VERSION = '^1.86.0'
export const OXLINT_TSGOLINT_VERSION = '^7.0.2003'

const LINT_SCRIPT = 'oxlint --type-aware'
const BUN_LINT_SCRIPT = 'bun lint --type-aware'

export const EnableOxlintInput = z.object({
  dryRun: z.boolean().optional(),
  /** Also merge the strict preset and set `lint.strict` in pikku.config.json. */
  strict: z.boolean().optional(),
})

export const EnableOxlintOutput = z.object({
  ok: z.boolean(),
  dryRun: z.boolean(),
  root: z.string(),
  packageManager: z.string(),
  /** What lints this app, as the user would run it. */
  lintCommand: z.string(),
  /** What was done (or, with --dry-run, would be done). */
  actions: z.array(z.string()),
  /** Line diffs of the files touched, only with --dry-run. */
  diffs: z.array(z.object({ file: z.string(), diff: z.string() })),
  /** Problems the command could not fix itself, each with what to do. */
  manual: z.array(z.string()),
  /** Check 1 findings left after the run (id: message). */
  remaining: z.array(z.string()),
  /** Number of oxlint diagnostics in the app source; reported, never fixed. */
  lintFindings: z.number().nullable(),
})
export type EnableOxlintOutput = z.infer<typeof EnableOxlintOutput>

export type InstallFn = (
  command: string,
  args: string[],
  cwd: string
) => Promise<number>

const defaultInstall: InstallFn = (command, args, cwd) =>
  new Promise((done) => {
    const child = spawn(command, args, { cwd, stdio: 'inherit' })
    child.on('error', () => done(127))
    child.on('close', (code) => done(code ?? 1))
  })

const REQUIRED_CONFIG = {
  options: { typeAware: true },
  rules: Object.fromEntries(OXLINT_REQUIRED_RULES.map((r) => [r, 'error'])),
}

const DEFAULT_PLUGINS = ['typescript', 'unicorn', 'oxc']

const ALL_POLICIES: PolicyLevels = policyLevels(undefined)

/** Tests, entry points and tooling read the disk, the environment and argv; the policy rules do not apply there. */
const exemptOverride = (levels: PolicyLevels) => {
  const rules = Object.keys(activePolicyRules(levels))
  return rules.length === 0
    ? undefined
    : {
        files: OXLINT_EXEMPT_FILES,
        rules: Object.fromEntries(rules.map((r) => [r, 'off'])),
      }
}

/** The component library is where raw elements are turned into components. */
const libraryOverride = (rules: string[]) => {
  const off = OXLINT_LIBRARY_RULES.filter((r) => rules.includes(r))
  return off.length === 0
    ? undefined
    : {
        files: OXLINT_LIBRARY_FILES,
        rules: Object.fromEntries(off.map((r) => [r, 'off'])),
      }
}

/** The strict preset's rules, without the ones OXLINT_REQUIRED_RULES / the policy already carry at error. */
const strictRules = (): Record<string, unknown> => ({ ...OXLINT_STRICT_RULES })

/** A config file as it should be written when none exists. */
export const newOxlintConfig = (
  levels: PolicyLevels = ALL_POLICIES,
  strict = false
): Record<string, unknown> => {
  const override = exemptOverride(levels)
  const library = libraryOverride(Object.keys(activePolicyRules(levels)))
  const overrides = [
    ...(override ? [override] : []),
    ...(library ? [library] : []),
    ...(strict ? strictOverrides() : []),
  ]
  return {
    $schema:
      'https://raw.githubusercontent.com/oxc-project/oxc/main/npm/oxlint/configuration_schema.json',
    plugins: strict
      ? [...new Set([...DEFAULT_PLUGINS, ...OXLINT_STRICT_PLUGINS])]
      : [...DEFAULT_PLUGINS],
    ...(policyJsPlugins(levels).length > 0
      ? { jsPlugins: policyJsPlugins(levels) }
      : {}),
    options: { ...REQUIRED_CONFIG.options },
    rules: {
      ...REQUIRED_CONFIG.rules,
      ...activePolicyRules(levels),
      ...(strict ? strictRules() : {}),
    },
    ...(overrides.length > 0 ? { overrides } : {}),
  }
}

export const snippetFor = (
  levels: PolicyLevels = ALL_POLICIES,
  strict = false
): string =>
  JSON.stringify(
    {
      plugins: strict
        ? [...OXLINT_STRICT_PLUGINS]
        : [...OXLINT_REQUIRED_PLUGINS],
      ...(policyJsPlugins(levels).length > 0
        ? { jsPlugins: policyJsPlugins(levels) }
        : {}),
      options: REQUIRED_CONFIG.options,
      rules: {
        ...REQUIRED_CONFIG.rules,
        ...activePolicyRules(levels),
        ...(strict ? strictRules() : {}),
      },
      ...(strict ? { overrides: strictOverrides() } : {}),
    },
    null,
    2
  )

const isOff = (v: unknown): boolean => {
  const level = Array.isArray(v) ? v[0] : v
  return level === 'off' || level === 'allow' || level === 0
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v)

export type MergeResult =
  | { kind: 'merged'; text: string; changed: boolean; warnings: string[] }
  | { kind: 'unsafe'; reason: string }

/**
 * Merge the required settings into the text of a `.oxlintrc.json`, keeping
 * every other key, rule, plugin and override. Returns the original text
 * untouched when nothing needs to change (so a second run is a no-op).
 * Anything that is not plain JSON is `unsafe`: it is never rewritten.
 */
export const mergeOxlintConfig = (
  text: string,
  levels: PolicyLevels = ALL_POLICIES,
  strict = false
): MergeResult => {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return {
      kind: 'unsafe',
      reason: 'it is not plain JSON (comments or trailing commas)',
    }
  }
  if (!isObject(parsed)) {
    return { kind: 'unsafe', reason: 'its top level is not an object' }
  }
  const config = structuredClone(parsed)
  let changed = false
  const warnings: string[] = []

  // plugins: when set it replaces oxlint's defaults, so add to it; when unset
  // `typescript` and `unicorn` are already on by default and stay that way.
  if (config.plugins !== undefined) {
    if (!Array.isArray(config.plugins)) {
      return { kind: 'unsafe', reason: '"plugins" is not an array' }
    }
    for (const plugin of strict
      ? OXLINT_STRICT_PLUGINS
      : OXLINT_REQUIRED_PLUGINS) {
      if (!config.plugins.includes(plugin)) {
        config.plugins.push(plugin)
        changed = true
      }
    }
  } else if (strict) {
    // `import` is not a default plugin, and setting `plugins` replaces the defaults.
    config.plugins = [
      ...new Set([...DEFAULT_PLUGINS, ...OXLINT_STRICT_PLUGINS]),
    ]
    changed = true
  }
  const jsPlugins = policyJsPlugins(levels)
  if (jsPlugins.length > 0) {
    const current = config.jsPlugins ?? []
    if (!Array.isArray(current)) {
      return { kind: 'unsafe', reason: '"jsPlugins" is not an array' }
    }
    const added = jsPlugins.filter((p) => !current.includes(p))
    if (added.length > 0) {
      config.jsPlugins = [...current, ...added]
      changed = true
    }
  }
  if (config.options !== undefined && !isObject(config.options)) {
    return { kind: 'unsafe', reason: '"options" is not an object' }
  }
  const options = (config.options ?? {}) as Record<string, unknown>
  if (options.typeAware !== true) {
    options.typeAware = true
    changed = true
  }
  config.options = options

  if (config.rules !== undefined && !isObject(config.rules)) {
    return { kind: 'unsafe', reason: '"rules" is not an object' }
  }
  const rules = (config.rules ?? {}) as Record<string, unknown>
  for (const rule of OXLINT_REQUIRED_RULES) {
    const current = rules[rule]
    if (current === undefined || !isError(current)) {
      // keep any options the user gave the rule, raise only the level
      rules[rule] = Array.isArray(current)
        ? ['error', ...current.slice(1)]
        : 'error'
      changed = true
    }
    for (const { holder, defeat } of defeatingOptionsIn(rule, rules[rule])) {
      delete holder[defeat.option]
      changed = true
    }
  }
  const addedPolicyRules: string[] = []
  for (const [rule, wanted] of Object.entries(activePolicyRules(levels))) {
    const current = rules[rule]
    const level = Array.isArray(wanted) ? wanted[0] : wanted
    const levelOk =
      current !== undefined &&
      (isError(current) || (level === 'warn' && !!current && current !== 'off'))
    if (!levelOk) {
      rules[rule] =
        Array.isArray(current) && current.length > 1
          ? [level, ...current.slice(1)]
          : wanted
      if (current === undefined) addedPolicyRules.push(rule)
      changed = true
    }
    if (
      rule === 'no-restricted-imports' ||
      rule === 'no-restricted-properties'
    ) {
      const value = Array.isArray(rules[rule])
        ? (rules[rule] as unknown[])
        : [rules[rule]]
      const missing = missingPolicyEntries(rule, value, wanted)
      if (missing.length > 0) {
        const wantedEntries = (wanted as unknown[]).slice(1)
        if (rule === 'no-restricted-imports') {
          const wantedPaths = (
            wantedEntries[0] as {
              paths: Array<{ name: string; importNames?: string[] }>
            }
          ).paths
          const options = isObject(value[1]) ? value[1] : { paths: [] }
          const paths = Array.isArray(options.paths) ? options.paths : []
          paths.push(
            ...wantedPaths.filter((p) =>
              missing.includes(
                p.importNames
                  ? `${p.name} (${p.importNames.join(', ')})`
                  : p.name
              )
            )
          )
          options.paths = paths
          rules[rule] = [
            value[0],
            options,
            ...value.slice(isObject(value[1]) ? 2 : 1),
          ]
        } else {
          rules[rule] = [
            ...value,
            ...(wantedEntries as RestrictedProperty[]).filter((p) =>
              missing.includes(`${p.object}.${p.property}`)
            ),
          ]
        }
        changed = true
      }
    }
  }
  if (strict) {
    for (const [rule, level] of Object.entries(OXLINT_STRICT_RULES)) {
      const current = rules[rule]
      if (level === 'off') {
        if (current === undefined) {
          rules[rule] = 'off'
          changed = true
        }
        continue
      }
      const ok =
        current !== undefined &&
        (isError(current) || (level === 'warn' && !!current && !isOff(current)))
      if (!ok) {
        // keep any options the user gave the rule, raise only the level
        rules[rule] =
          Array.isArray(current) && current.length > 1
            ? [level, ...current.slice(1)]
            : level
        changed = true
      }
    }
  }
  config.rules = rules

  // `process.env` is now `no-restricted-properties`; the rule this key used to
  // write would report every site twice.
  if (
    levels.enforceVariablesService !== 'off' &&
    rules['node/no-process-env'] === 'error'
  ) {
    delete rules['node/no-process-env']
    changed = true
  }

  // only the rules just added are exempted: a later override wins, so writing
  // the others again would undo what the app set for them
  if (addedPolicyRules.length > 0) {
    const overrides = Array.isArray(config.overrides) ? config.overrides : []
    const exemptions = [
      {
        files: OXLINT_EXEMPT_FILES,
        rules: Object.fromEntries(addedPolicyRules.map((r) => [r, 'off'])),
      },
      libraryOverride(addedPolicyRules),
    ].filter((o) => o !== undefined)
    for (const { files, rules: off } of exemptions) {
      const existing = overrides.find(
        (o) =>
          isObject(o) &&
          isObject(o.rules) &&
          Array.isArray(o.files) &&
          files.every((f) => (o.files as unknown[]).includes(f))
      ) as { rules: Record<string, unknown> } | undefined
      if (existing) existing.rules = { ...off, ...existing.rules }
      else overrides.push({ files, rules: off })
    }
    config.overrides = overrides
  }

  if (strict) {
    const overrides = Array.isArray(config.overrides) ? config.overrides : []
    for (const wanted of strictOverrides()) {
      const rule = Object.keys(wanted.rules)[0]
      const present = overrides.some(
        (o) =>
          isObject(o) &&
          isObject(o.rules) &&
          o.rules[rule] !== undefined &&
          Array.isArray(o.files) &&
          wanted.files.every((f) => (o.files as unknown[]).includes(f))
      )
      if (!present) {
        overrides.push(wanted)
        changed = true
      }
    }
    config.overrides = overrides
  }

  if (Array.isArray(config.overrides)) {
    for (const override of config.overrides) {
      if (!isObject(override) || !isObject(override.rules)) continue
      for (const rule of OXLINT_REQUIRED_RULES) {
        const level = override.rules[rule]
        if (
          strict &&
          rule === 'typescript/no-floating-promises' &&
          isStrictTestOverride(override.files)
        ) {
          continue
        }
        if (
          (level !== undefined && !isError(level)) ||
          defeatingOptionsIn(rule, level).length > 0
        ) {
          warnings.push(
            `an override for ${JSON.stringify(override.files ?? [])} lowers ${rule}; left as is, remove it`
          )
        }
      }
    }
  }

  if (!changed) return { kind: 'merged', text, changed: false, warnings }
  return {
    kind: 'merged',
    text: JSON.stringify(config, null, 2) + '\n',
    changed: true,
    warnings,
  }
}

/** Naive line diff: enough to read a plan, not a patch. */
export const lineDiff = (before: string, after: string): string => {
  const a = before.split('\n')
  const b = after.split('\n')
  const inA = new Set(a)
  const inB = new Set(b)
  return [
    ...a.filter((l) => !inB.has(l)).map((l) => `- ${l}`),
    ...b.filter((l) => !inA.has(l)).map((l) => `+ ${l}`),
  ].join('\n')
}

/**
 * The script to write for `scripts.lint`, or undefined to leave it. A missing
 * one becomes `oxlint --type-aware`, or `bun lint --type-aware` on Bun; one that
 * lints without `--type-aware` gets the flag, but only when the config does not
 * already set `typeAware`.
 */
export const fixLintScript = (
  current: unknown,
  configSetsTypeAware: boolean,
  bun = false
): string | undefined => {
  if (current === undefined) return bun ? BUN_LINT_SCRIPT : LINT_SCRIPT
  if (typeof current !== 'string') return undefined
  if (configSetsTypeAware) return undefined
  if (!LINT_COMMAND.test(current) || current.includes('--type-aware')) {
    return undefined
  }
  return current.replace(LINT_COMMAND, (command) => `${command} --type-aware`)
}

export const installArgs = (
  pm: PackageManager,
  installDir: string,
  names: string[]
): string[] => {
  if (names.length === 0) return ['install']
  if (pm === 'npm') return ['install', '-D', ...names]
  if (pm === 'pnpm') {
    const workspace = existsSync(join(installDir, 'pnpm-workspace.yaml'))
    return ['add', '-D', ...(workspace ? ['-w'] : []), ...names]
  }
  return ['add', pm === 'yarn' ? '-D' : '-d', ...names]
}

/** Whether the nearest `@pikku/cli` above `dir` ships a plugin with `rules`. */
const resolvesPlugin = (dir: string, rules: string[]): boolean => {
  for (let at = dir; ; at = dirname(at)) {
    const manifest = join(at, 'node_modules', '@pikku', 'cli', 'package.json')
    if (existsSync(manifest)) {
      const entry = JSON.parse(readFileSync(manifest, 'utf8')).exports?.[
        './oxlint'
      ]
      if (!entry) return false
      // a rule the plugin lacks makes the linter reject the whole config
      const plugin = join(dirname(manifest), entry)
      if (!existsSync(plugin)) return false
      const source = readFileSync(plugin, 'utf8')
      return rules.every((r) =>
        source.includes(`'${r.slice('pikku/'.length)}'`)
      )
    }
    if (dirname(at) === at) return false
  }
}

type PackageJson = Record<string, unknown> & {
  scripts?: Record<string, unknown>
}

export const runEnableOxlint = async (
  root: string,
  {
    dryRun = false,
    strict: strictFlag = false,
    install = defaultInstall,
    exec,
    linter = bunLinter(),
  }: {
    dryRun?: boolean
    strict?: boolean
    install?: InstallFn
    exec?: OxlintExec
    /** `bun lint`, or null to use the app's own oxlint. */
    linter?: Linter | null
  } = {}
): Promise<EnableOxlintOutput> => {
  const out: EnableOxlintOutput = {
    ok: true,
    dryRun,
    root,
    packageManager: 'bun',
    lintCommand: linter ? BUN_LINT_SCRIPT : LINT_SCRIPT,
    actions: [],
    diffs: [],
    manual: [],
    remaining: [],
    lintFindings: null,
  }
  const rel = (p: string) => relative(root, p) || '.'
  const project = await loadProject(root)
  if (!project) {
    out.ok = false
    out.manual.push(`no pikku.config.json in ${root}: run from a pikku app`)
    return out
  }
  const pm = detectPackageManager(project.installDir)
  out.packageManager = pm
  const pkgPath = join(project.installDir, 'package.json')

  // 1. dependencies
  const located = await locateOxlint(project)
  const missing = (['oxlint', 'oxlint-tsgolint'] as const).filter(
    (n) => !located.declared[n]
  )
  const notInstalled = !located.bin || !located.tsgolintInstalled
  // The policy rules' JS plugin resolves from the directory of the oxlint
  // config, and an entry that does not resolve stops the whole lint run.
  const pluginDir = findOxlintConfig(project)?.dir ?? project.installDir
  const pluginRules = policyPluginRules(policyLevels(project.config.lint))
  const needsPlugin = pluginRules.length > 0
  const needsCli = needsPlugin && !resolvesPlugin(pluginDir, pluginRules)
  let installNames: string[] = []
  let doInstall = false
  if (linter && !needsCli) {
    out.actions.push('dependencies: none needed, the linter is built into Bun')
  } else if (needsCli || missing.length > 0) {
    installNames = [
      // also updates a declared @pikku/cli too old to ship the plugin
      ...(needsCli ? ['@pikku/cli'] : []),
      ...(linter ? [] : missing).map(
        (n) =>
          `${n}@${n === 'oxlint' ? OXLINT_VERSION : OXLINT_TSGOLINT_VERSION}`
      ),
    ]
    doInstall = true
    out.actions.push(
      `devDependencies ${rel(pkgPath)}: add ${installNames.join(' ')} (${pm})`
    )
  } else if (notInstalled) {
    doInstall = true
    out.actions.push(
      `install: declared but missing from node_modules (${pm} install)`
    )
  } else {
    out.actions.push(
      'dependencies: oxlint and oxlint-tsgolint already installed'
    )
  }

  // 2. config
  const levels = policyLevels(project.config.lint)
  // `--strict` turns the preset on; a project that already set `lint.strict` keeps it.
  const strict = strictFlag || isStrict(project.config.lint)
  const existing = findOxlintConfig(project)
  let configSetsTypeAware = false
  const writes: Array<{ file: string; before: string; after: string }> = []
  if (!existing) {
    const file = join(project.installDir, OXLINT_CONFIG_FILES[0])
    const after =
      JSON.stringify(newOxlintConfig(levels, strict), null, 2) + '\n'
    writes.push({ file, before: '', after })
    configSetsTypeAware = true
    out.actions.push(`config: create ${rel(file)}`)
  } else if (existing.file.endsWith('.oxlintrc.json')) {
    const before = await readFile(existing.file, 'utf8')
    const merged = mergeOxlintConfig(before, levels, strict)
    if (merged.kind === 'unsafe') {
      out.ok = false
      out.manual.push(
        `cannot edit ${rel(existing.file)} safely: ${merged.reason}. Merge this into it by hand:\n${snippetFor(levels, strict)}`
      )
    } else {
      configSetsTypeAware = true
      out.manual.push(...merged.warnings)
      if (merged.changed) {
        writes.push({ file: existing.file, before, after: merged.text })
        out.actions.push(`config: update ${rel(existing.file)}`)
      } else {
        out.actions.push(`config: ${rel(existing.file)} already complete`)
      }
    }
  } else {
    out.ok = false
    out.manual.push(
      `cannot edit ${rel(existing.file)} safely: only .oxlintrc.json is rewritten. Add this to it by hand (plugins, options.typeAware, rules):\n${snippetFor(levels, strict)}`
    )
  }

  // `pikku validate` reads `lint.strict` to know the preset is required.
  const configPath = join(project.root, 'pikku.config.json')
  let pikkuConfigBefore: string | undefined
  let pikkuConfigAfter: string | undefined
  if (strictFlag && !isStrict(project.config.lint)) {
    pikkuConfigBefore = await readFile(configPath, 'utf8')
    const parsed = JSON.parse(pikkuConfigBefore) as Record<string, unknown>
    parsed.lint = {
      ...(isObject(parsed.lint) ? parsed.lint : {}),
      strict: true,
    }
    pikkuConfigAfter = JSON.stringify(parsed, null, 2) + '\n'
    out.actions.push(
      'config: set "lint": { "strict": true } in pikku.config.json'
    )
  }

  // 3. lint script
  const pkgText = existsSync(pkgPath) ? await readFile(pkgPath, 'utf8') : null
  let pkgAfter: string | undefined
  if (pkgText) {
    const pkg = JSON.parse(pkgText) as PackageJson
    const next = fixLintScript(pkg.scripts?.lint, configSetsTypeAware, !!linter)
    if (next !== undefined) {
      pkg.scripts = { ...pkg.scripts, lint: next }
      pkgAfter = JSON.stringify(pkg, null, 2) + '\n'
      out.actions.push(`script: ${rel(pkgPath)} lint = "${next}"`)
    } else if (
      typeof pkg.scripts?.lint === 'string' &&
      !LINT_COMMAND.test(pkg.scripts.lint)
    ) {
      out.manual.push(
        `scripts.lint is "${pkg.scripts.lint}", not the linter: left unchanged; run \`${out.lintCommand}\` alongside it`
      )
    }
  }

  if (
    out.ok &&
    !doInstall &&
    !writes.length &&
    !pikkuConfigAfter &&
    !pkgAfter
  ) {
    out.actions.push('oxlint is already enabled')
  }
  if (dryRun) {
    for (const w of writes) {
      out.diffs.push({ file: rel(w.file), diff: lineDiff(w.before, w.after) })
    }
    if (pikkuConfigAfter && pikkuConfigBefore) {
      out.diffs.push({
        file: rel(configPath),
        diff: lineDiff(pikkuConfigBefore, pikkuConfigAfter),
      })
    }
    if (pkgAfter && pkgText) {
      out.diffs.push({
        file: rel(pkgPath),
        diff: lineDiff(pkgText, pkgAfter),
      })
    }
    return out
  }

  for (const w of writes) await writeFile(w.file, w.after, 'utf8')
  if (pikkuConfigAfter) await writeFile(configPath, pikkuConfigAfter, 'utf8')

  // The package manager rewrites package.json itself when it adds, so the
  // script edit goes in first and the add merges into it.
  if (pkgAfter) await writeFile(pkgPath, pkgAfter, 'utf8')

  if (doInstall) {
    const args = installArgs(pm, project.installDir, installNames)
    const code = await install(pm, args, project.installDir)
    if (code !== 0) {
      out.ok = false
      out.manual.push(
        `install failed (exit ${code}): run \`${pm} ${args.join(' ')}\` in ${rel(project.installDir)}`
      )
    }
  }

  // without the plugin, write the config as if its key were off
  if (needsPlugin && !resolvesPlugin(pluginDir, pluginRules)) {
    const without = { ...levels }
    for (const key of Object.keys(OXLINT_POLICY_RULES) as PolicyKey[]) {
      const rules = Object.keys(OXLINT_POLICY_RULES[key].rules)
      if (rules.some((r) => r.startsWith('pikku/'))) without[key] = 'off'
    }
    for (const w of writes) {
      const merged = w.before
        ? mergeOxlintConfig(w.before, without, strict)
        : undefined
      await writeFile(
        w.file,
        merged?.kind === 'merged'
          ? merged.text
          : JSON.stringify(newOxlintConfig(without, strict), null, 2) + '\n',
        'utf8'
      )
    }
    out.ok = false
    out.manual.push(
      `${OXLINT_PIKKU_PLUGIN} does not resolve from ${rel(pluginDir)} with these rules, so they were not added: install @pikku/cli there, then run \`pikku enable oxlint\` again`
    )
  }

  // 4. re-check
  const findings = await runOxlintSetupChecks(root, exec, false, linter)
  out.remaining = findings
    .filter((f) => f.severity !== 'info')
    .map((f) => `${f.id}: ${f.message}`)
  if (out.remaining.length > 0) out.ok = false
  if (!findings.some((f) => f.id === 'oxlint-not-installed')) {
    const run = await runOxlintRun(root, exec, linter)
    out.lintFindings = run.filter(
      (f) => f.id.startsWith('oxlint-') && f.severity !== 'info'
    ).length
  }
  return out
}

export const renderEnableOxlint = (
  _s: unknown,
  o: EnableOxlintOutput
): void => {
  console.log(
    `enable oxlint: ${o.ok ? 'ok' : 'incomplete'}${o.dryRun ? ' (dry run, nothing written)' : ''} root=${o.root} pm=${o.packageManager}`
  )
  for (const a of o.actions) console.log(`${o.dryRun ? 'plan' : 'done'}: ${a}`)
  for (const d of o.diffs) console.log(`diff ${d.file}\n${d.diff}`)
  for (const m of o.manual) console.log(`manual: ${m}`)
  for (const r of o.remaining) console.log(`remaining: ${r}`)
  if (o.lintFindings !== null) {
    console.log(
      `lint: ${o.lintFindings} oxlint finding(s) in app source, not fixed (run \`pikku validate\` to list them)`
    )
  }
  if (o.ok && !o.dryRun) {
    console.log(
      `Run ${o.lintCommand} in the project. Add the lint check to CI and run pikku validate to review any findings.`
    )
  }
  if (!o.ok) process.exitCode = 1
}
