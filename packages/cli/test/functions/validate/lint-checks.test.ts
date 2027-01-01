import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { dirname, join, resolve } from 'node:path'
import { describe, test } from 'node:test'
import { stringify as stringifyToml } from 'smol-toml'
import { newLintConfig } from '../../../src/functions/validate/lint-enable.js'
import {
  LINT_REQUIRED_RULES,
  LINT_STRICT_RULES,
  LINT_STRICT_TEST_FILES,
  strictOverrides,
  LINT_MAX_FINDINGS,
  activePolicyRules,
  missingPolicyEntries,
  policyLevels,
  lintRunArgs,
  LINT_COMMAND,
  LINT_ARGS,
  runLintRun,
  runLintSetupChecks as setupChecks,
  type ExecResult,
  type LintExec,
} from '../../../src/functions/validate/lint-checks.js'

/**
 * The setup checks, with the `typeAware` and `overrides` of a faked resolved
 * config written where the checks read them: bunfig.toml.
 */
const runLintSetupChecks = async (
  root: string,
  exec?: LintExec,
  platform = false
) => {
  const peek = (exec as { peek?: () => ExecResult } | undefined)?.peek
  const file = join(root, 'bunfig.toml')
  if (peek && existsSync(file)) {
    try {
      const { typeAware, overrides } = JSON.parse(peek().stdout)
      await writeFile(
        file,
        stringifyToml({ lint: { typeAware, overrides: overrides ?? [] } })
      )
    } catch {
      // a faked failure has no config to write
    }
  }
  return setupChecks(root, exec, platform)
}

const write = async (root: string, rel: string, contents: string) => {
  const path = join(root, rel)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, contents, 'utf8')
}

type AppOptions = {
  declared?: string[]
  config?: boolean
  scripts?: Record<string, string>
  pikkuConfig?: Record<string, unknown>
  lockfile?: string
}

/** The app's `@pikku/cli`, which its `plugins` entry resolves through. */
const linkCli = async (root: string) => {
  await mkdir(join(root, 'node_modules/@pikku'), { recursive: true })
  await symlink(
    fileURLToPath(new URL('../../..', import.meta.url)),
    join(root, 'node_modules/@pikku/cli')
  )
}

const makeApp = async (opts: AppOptions = {}) => {
  const {
    declared = [],
    config = true,
    scripts = {},
    pikkuConfig = {},
    lockfile = 'bun.lock',
  } = opts
  const root = await mkdtemp(join(tmpdir(), 'pikku-lint-'))
  await write(
    root,
    'pikku.config.json',
    JSON.stringify({
      base: 'packages/functions',
      ...pikkuConfig,
    })
  )
  await write(
    root,
    'package.json',
    JSON.stringify({
      name: 'app',
      scripts,
      devDependencies: Object.fromEntries(declared.map((d) => [d, '*'])),
    })
  )
  await write(root, lockfile, '')
  await linkCli(root)
  await write(root, 'packages/functions/src/index.ts', 'export {}\n')
  if (config) await write(root, 'bunfig.toml', '[lint]\n')
  return root
}

/** What `--print-config` prints for a rule: `deny`, with the options one level down. */
const printed = (value: unknown): unknown =>
  Array.isArray(value) ? ['error', value.slice(1)] : 'error'

const REQUIRED_DENY: Record<string, unknown> = Object.fromEntries(
  LINT_REQUIRED_RULES.map((rule) => [rule, 'error'])
)

const RESOLVED_POLICY_RULES: Record<string, unknown> = Object.fromEntries(
  Object.entries(activePolicyRules(policyLevels(undefined))).map(
    ([rule, value]) => [rule, printed(value)]
  )
)

/**
 * The `--print-config` of a compliant app. `rules` and `plugins` given in
 * `over` replace the required ones while the policy rules stay, so a test about one rule set is not also failing the other.
 */
const resolvedConfig = (over: Record<string, unknown> = {}) => {
  const { rules, ...rest } = over as { rules?: Record<string, unknown> }
  return {
    rules: {
      ...RESOLVED_POLICY_RULES,
      ...(rules ?? REQUIRED_DENY),
    },
    typeAware: true,
    overrides: [],
    ...rest,
  }
}

/** A faked `bun lint --format json` report of `diagnostics`. */
const report = (
  cwd: string,
  { diagnostics, number_of_files = 1 }: any
): unknown[] => {
  const clean = number_of_files === 0 ? [] : [{ filePath: cwd, messages: [] }]
  return [
    ...clean,
    ...diagnostics.map((d: any) => ({
      filePath: join(cwd, d.filename ?? ''),
      messages: [
        {
          ruleId: d.code
            ? d.code
                .replace(/^eslint\((.+)\)$/, '$1')
                .replace(/^(.+)\((.+)\)$/, '$1/$2')
            : null,
          severity: d.severity === 'error' ? 2 : 1,
          message: d.message,
          line: d.labels?.[0]?.span?.line,
          column: d.labels?.[0]?.span?.column,
        },
      ],
    })),
  ]
}

const reply = (
  stdout: unknown,
  extra: Partial<ExecResult> = {}
): ExecResult => ({
  code: 0,
  stdout: typeof stdout === 'string' ? stdout : JSON.stringify(stdout),
  stderr: '',
  timedOut: false,
  ...extra,
})

type Call = { file: string; args: string[]; cwd: string; timeoutMs: number }
const fakeExec = (
  handler: (call: Call) => ExecResult
): { exec: LintExec; calls: Call[] } => {
  const calls: Call[] = []
  const exec: LintExec = async (file, args, opts) => {
    const call = { file, args, ...opts }
    calls.push(call)
    const result = handler(call)
    return result.stdout.includes('"diagnostics"')
      ? {
          ...result,
          stdout: JSON.stringify(report(call.cwd, JSON.parse(result.stdout))),
        }
      : result
  }
  return {
    calls,
    exec: Object.assign(exec, {
      peek: () =>
        handler({ file: '', args: ['--print-config'], cwd: '', timeoutMs: 0 }),
    }),
  }
}

const cleanup = (root: string) => rm(root, { recursive: true, force: true })
const ids = (findings: Array<{ id: string }>) => findings.map((f) => f.id)

describe('lint setup checks', () => {
  test('a configured, type-aware app is clean', async () => {
    const root = await makeApp()
    try {
      const { exec, calls } = fakeExec(() => reply(resolvedConfig()))
      assert.deepEqual(await runLintSetupChecks(root, exec), [])
      // Run from the directory holding the config.
      assert.equal(calls[0]!.file, process.execPath)
      assert.deepEqual(calls[0]!.args, [
        ...LINT_ARGS,
        '--print-config',
        'pikku-lint-probe.ts',
      ])
      assert.equal(calls[0]!.cwd, root)
    } finally {
      await cleanup(root)
    }
  })

  test('no config file reports lint-config-missing with the snippet', async () => {
    const root = await makeApp({ config: false })
    try {
      const { exec, calls } = fakeExec(() => reply(resolvedConfig()))
      const findings = await runLintSetupChecks(root, exec)
      assert.deepEqual(ids(findings), ['lint-config-missing'])
      assert.match(
        findings[0]!.fixHint,
        /"typescript\/no-misused-promises" = "error"/
      )
      assert.match(findings[0]!.fixHint, /typeAware = true/)
      assert.equal(calls.length, 0)
    } finally {
      await cleanup(root)
    }
  })

  test('a rule at warn, or absent, is lint-rule-missing', async () => {
    const root = await makeApp()
    try {
      const { exec } = fakeExec(() =>
        reply(
          resolvedConfig({
            rules: { 'typescript/no-floating-promises': 'warn' },
          })
        )
      )
      const findings = await runLintSetupChecks(root, exec)
      assert.deepEqual(ids(findings), ['lint-rule-missing'])
      const f = findings[0]!
      assert.match(f.message, /no-floating-promises: set to "warn"/)
      assert.match(f.message, /no-misused-promises: not enabled/)
      assert.equal(f.path, join(root, 'bunfig.toml'))
    } finally {
      await cleanup(root)
    }
  })

  test('an override that weakens a rule is reported', async () => {
    const root = await makeApp()
    try {
      const { exec } = fakeExec(() =>
        reply(
          resolvedConfig({
            overrides: [
              {
                files: ['**/*.test.ts'],
                rules: { 'typescript/no-floating-promises': 'off' },
              },
            ],
          })
        )
      )
      const findings = await runLintSetupChecks(root, exec)
      assert.deepEqual(ids(findings), ['lint-rule-missing'])
      assert.match(
        findings[0]!.message,
        /override for \["\*\*\/\*\.test\.ts"\]/
      )
    } finally {
      await cleanup(root)
    }
  })

  test('checksConditionals: false defeats no-misused-promises', async () => {
    const root = await makeApp()
    try {
      const { exec } = fakeExec(() =>
        reply(
          resolvedConfig({
            rules: {
              'typescript/no-misused-promises': [
                'error',
                { checksConditionals: false },
              ],
              'typescript/no-floating-promises': 'error',
            },
          })
        )
      )
      const findings = await runLintSetupChecks(root, exec)
      assert.deepEqual(ids(findings), ['lint-rule-missing'])
      assert.match(findings[0]!.message, /checksConditionals/)
    } finally {
      await cleanup(root)
    }
  })

  test('options nested the way --print-config prints them are still read', async () => {
    const root = await makeApp()
    try {
      const { exec } = fakeExec(() =>
        reply(
          resolvedConfig({
            rules: {
              'typescript/no-misused-promises': [
                'error',
                [{ checksConditionals: false }],
              ],
              'typescript/no-floating-promises': 'error',
              'no-empty': 'error',
            },
          })
        )
      )
      const findings = await runLintSetupChecks(root, exec)
      assert.deepEqual(ids(findings), ['lint-rule-missing'])
      assert.match(findings[0]!.message, /checksConditionals/)
    } finally {
      await cleanup(root)
    }
  })

  test('allowEmptyCatch: true defeats no-empty', async () => {
    const root = await makeApp()
    try {
      const { exec } = fakeExec(() =>
        reply(
          resolvedConfig({
            rules: {
              'typescript/no-misused-promises': 'error',
              'typescript/no-floating-promises': 'error',
              'no-empty': ['error', [{ allowEmptyCatch: true }]],
            },
          })
        )
      )
      const findings = await runLintSetupChecks(root, exec)
      assert.deepEqual(ids(findings), ['lint-rule-missing'])
      assert.match(
        findings[0]!.message,
        /no-empty: "allowEmptyCatch" is true, so an empty `catch \{\}` is not reported/
      )
    } finally {
      await cleanup(root)
    }
  })

  test('ban-ts-comment and no-explicit-any at warn, or absent, are missing', async () => {
    const root = await makeApp()
    try {
      const { exec } = fakeExec(() =>
        reply(
          resolvedConfig({
            rules: {
              ...REQUIRED_DENY,
              'typescript/ban-ts-comment': 'warn',
              'typescript/no-explicit-any': undefined,
            },
          })
        )
      )
      const findings = await runLintSetupChecks(root, exec)
      assert.deepEqual(ids(findings), ['lint-rule-missing'])
      assert.match(findings[0]!.message, /ban-ts-comment: set to "warn"/)
      assert.match(findings[0]!.message, /no-explicit-any: not enabled/)
      assert.match(findings[0]!.message, /`@ts-ignore`/)
    } finally {
      await cleanup(root)
    }
  })

  test('options that let @ts-ignore, @ts-nocheck, a bare @ts-expect-error or any rest args through are refused', async () => {
    const root = await makeApp()
    try {
      const { exec } = fakeExec(() =>
        reply(
          resolvedConfig({
            rules: {
              ...REQUIRED_DENY,
              'typescript/ban-ts-comment': [
                'error',
                [
                  {
                    'ts-ignore': 'allow-with-description',
                    'ts-nocheck': false,
                    'ts-expect-error': false,
                  },
                ],
              ],
              'typescript/no-explicit-any': [
                'error',
                [{ ignoreRestArgs: true }],
              ],
            },
          })
        )
      )
      const findings = await runLintSetupChecks(root, exec)
      assert.deepEqual(ids(findings), ['lint-rule-missing'])
      const { message } = findings[0]!
      assert.match(
        message,
        /ban-ts-comment: "ts-ignore" is "allow-with-description", so `\/\/ @ts-ignore` is allowed/
      )
      assert.match(message, /"ts-nocheck" is false/)
      assert.match(
        message,
        /"ts-expect-error" is false, so `\/\/ @ts-expect-error` is allowed without a reason/
      )
      assert.match(
        message,
        /no-explicit-any: "ignoreRestArgs" is true, so `...args: any\[\]` is not reported/
      )
    } finally {
      await cleanup(root)
    }
  })

  test('ban-ts-comment options at or above the default pass', async () => {
    const root = await makeApp()
    try {
      const { exec } = fakeExec(() =>
        reply(
          resolvedConfig({
            rules: {
              ...REQUIRED_DENY,
              'typescript/ban-ts-comment': [
                'error',
                [
                  {
                    'ts-ignore': true,
                    'ts-nocheck': true,
                    'ts-expect-error': 'allow-with-description',
                  },
                ],
              ],
              'typescript/no-explicit-any': [
                'error',
                [{ ignoreRestArgs: false, fixToUnknown: true }],
              ],
            },
          })
        )
      )
      assert.deepEqual(await runLintSetupChecks(root, exec), [])
    } finally {
      await cleanup(root)
    }
  })

  test('an override that lets tests use any, or sets a defeating option, is reported', async () => {
    const root = await makeApp()
    try {
      const { exec } = fakeExec(() =>
        reply(
          resolvedConfig({
            overrides: [
              {
                files: ['**/*.test.ts'],
                rules: {
                  'typescript/no-explicit-any': 'off',
                  'typescript/ban-ts-comment': [
                    'error',
                    [{ 'ts-ignore': false }],
                  ],
                  'unicorn/no-abusive-eslint-disable': 'warn',
                },
              },
            ],
          })
        )
      )
      const findings = await runLintSetupChecks(root, exec)
      assert.deepEqual(ids(findings), ['lint-rule-missing'])
      const { message } = findings[0]!
      assert.match(
        message,
        /no-explicit-any: an override for \["\*\*\/\*\.test\.ts"\] sets it to "off"/
      )
      assert.match(
        message,
        /ban-ts-comment: in an override for \["\*\*\/\*\.test\.ts"\], "ts-ignore" is false/
      )
      assert.match(message, /no-abusive-eslint-disable: an override/)
    } finally {
      await cleanup(root)
    }
  })

  test('no-empty off is reported without blaming the typescript plugin', async () => {
    const root = await makeApp()
    try {
      const { exec } = fakeExec(() =>
        reply(
          resolvedConfig({
            plugins: ['react'],
            rules: {
              'typescript/no-misused-promises': 'error',
              'typescript/no-floating-promises': 'error',
            },
          })
        )
      )
      const findings = await runLintSetupChecks(root, exec)
      assert.deepEqual(ids(findings), ['lint-rule-missing'])
      assert.match(findings[0]!.message, /no-empty: not enabled/)
      assert.doesNotMatch(
        findings[0]!.message,
        /no-empty: the "typescript" plugin/
      )
    } finally {
      await cleanup(root)
    }
  })

  test('lint keys decide which policy rules are required', async () => {
    const bare = {
      plugins: ['unicorn', 'typescript', 'oxc'],
      rules: REQUIRED_DENY,
      typeAware: true,
      overrides: [],
    }
    const enforced = await makeApp()
    const warned = await makeApp({
      pikkuConfig: {
        lint: {
          enforceContentService: 'warn',
          enforceVariablesService: 'off',
          enforceSupervisor: 'off',
          enforceCliCommands: 'off',
          enforceThrowingQueries: 'off',
          enforceTypedErrors: 'off',
          enforcePermissionGate: 'off',
          enforceNoSessionGuard: 'off',
          enforceCardState: 'off',
          enforceFunctionStyle: 'off',
          enforceBlocks: 'off',
          enforceBlockLook: 'off',
        },
      },
    })
    try {
      const findings = await runLintSetupChecks(
        enforced,
        fakeExec(() => reply(bare)).exec
      )
      assert.deepEqual(
        findings.map((f) => [f.id, f.severity]),
        [
          ['lint-enforce-content-service', 'error'],
          ['lint-enforce-variables-service', 'error'],
          ['lint-enforce-supervisor', 'error'],
          ['lint-enforce-cli-commands', 'error'],
          ['lint-enforce-throwing-queries', 'error'],
          ['lint-enforce-typed-errors', 'error'],
          ['lint-enforce-permission-gate', 'error'],
          ['lint-enforce-no-session-guard', 'error'],
          ['lint-enforce-card-state', 'error'],
          ['lint-enforce-function-style', 'error'],
          ['lint-enforce-blocks', 'error'],
          ['lint-enforce-block-look', 'warn'],
        ]
      )
      assert.match(findings[0]!.fixHint, /"enforceContentService": "off"/)
      assert.match(findings[3]!.fixHint, /"enforceCliCommands": "off"/)

      const relaxed = await runLintSetupChecks(
        warned,
        fakeExec(() => reply(bare)).exec
      )
      assert.deepEqual(
        relaxed.map((f) => [f.id, f.severity]),
        [['lint-enforce-content-service', 'warn']]
      )
    } finally {
      await cleanup(enforced)
      await cleanup(warned)
    }
  })

  const resolvedWith = (policy: Record<string, unknown>) =>
    resolvedConfig({
      rules: { ...REQUIRED_DENY, ...policy },
    })
  const policyRules = (drop: string[], over: Record<string, unknown> = {}) => ({
    ...Object.fromEntries(
      Object.entries(RESOLVED_POLICY_RULES).filter(([r]) => !drop.includes(r))
    ),
    ...over,
  })

  test('no-restricted-imports must name every fs module', async () => {
    const root = await makeApp({
      pikkuConfig: {
        lint: { enforceSupervisor: 'off', enforceCliCommands: 'off' },
      },
    })
    try {
      const { exec } = fakeExec(() =>
        reply(
          resolvedWith(
            policyRules([], {
              'no-restricted-imports': ['error', [{ paths: ['fs'] }]],
            })
          )
        )
      )
      const findings = await runLintSetupChecks(root, exec)
      assert.deepEqual(ids(findings), ['lint-enforce-content-service'])
      assert.match(
        findings[0]!.message,
        /does not restrict node:fs, fs\/promises, node:fs\/promises, fs-extra, graceful-fs/
      )
    } finally {
      await cleanup(root)
    }
  })

  test('the legacy node/no-process-env alone no longer satisfies the variables key', async () => {
    const root = await makeApp()
    try {
      const { exec } = fakeExec(() =>
        reply(
          resolvedConfig({
            plugins: ['typescript', 'unicorn', 'node'],
            rules: {
              ...REQUIRED_DENY,
              'no-restricted-properties': undefined,
              'node/no-process-env': 'error',
            },
          })
        )
      )
      const findings = await runLintSetupChecks(root, exec)
      assert.deepEqual(ids(findings), [
        'lint-enforce-variables-service',
        'lint-enforce-supervisor',
        'lint-enforce-cli-commands',
      ])
      assert.match(
        findings[0]!.message,
        /no-restricted-properties: not enabled/
      )
    } finally {
      await cleanup(root)
    }
  })

  test('no-restricted-properties must name every property of its keys', async () => {
    const root = await makeApp()
    try {
      const { exec } = fakeExec(() =>
        reply(
          resolvedWith(
            policyRules([], {
              'no-restricted-properties': [
                'error',
                [
                  { object: 'process', property: 'argv' },
                  { object: 'Bun', property: 'spawn' },
                ],
              ],
            })
          )
        )
      )
      const findings = await runLintSetupChecks(root, exec)
      assert.deepEqual(
        findings.map((f) => [
          f.id,
          f.message.match(/does not restrict (.*?)(?:; |\. Code)/)![1],
        ]),
        [
          [
            'lint-enforce-variables-service',
            'process.env, globalThis.process, global.process, self.process',
          ],
          [
            'lint-enforce-supervisor',
            'Bun.spawnSync, Bun.$, globalThis.Bun, global.Bun, self.Bun',
          ],
          [
            'lint-enforce-cli-commands',
            'Bun.argv, Deno.args, globalThis.process, global.process, self.process, globalThis.Bun, global.Bun, self.Bun, globalThis.Deno, global.Deno, self.Deno',
          ],
        ]
      )
    } finally {
      await cleanup(root)
    }
  })

  test('globalThis, global and self forms of process, Bun and Deno must be restricted too', async () => {
    const root = await makeApp()
    try {
      const { exec } = fakeExec(() =>
        reply(
          resolvedWith(
            policyRules([], {
              'no-restricted-properties': [
                'error',
                [
                  { object: 'process', property: 'env' },
                  { object: 'process', property: 'argv' },
                  { object: 'Bun', property: 'spawn' },
                  { object: 'Bun', property: 'spawnSync' },
                  { object: 'Bun', property: '$' },
                  { object: 'Bun', property: 'argv' },
                  { object: 'Deno', property: 'args' },
                ],
              ],
            })
          )
        )
      )
      const findings = await runLintSetupChecks(root, exec)
      assert.deepEqual(
        findings.map((f) => [
          f.id,
          f.message.match(/does not restrict (.*?)(?:; |\. Code)/)![1],
        ]),
        [
          [
            'lint-enforce-variables-service',
            'globalThis.process, global.process, self.process',
          ],
          ['lint-enforce-supervisor', 'globalThis.Bun, global.Bun, self.Bun'],
          [
            'lint-enforce-cli-commands',
            'globalThis.process, global.process, self.process, globalThis.Bun, global.Bun, self.Bun, globalThis.Deno, global.Deno, self.Deno',
          ],
        ]
      )
    } finally {
      await cleanup(root)
    }
  })

  test('supervisor and cli-commands name their modules', async () => {
    const root = await makeApp({
      pikkuConfig: {
        lint: { enforceContentService: 'off', enforceVariablesService: 'off' },
      },
    })
    try {
      const { exec } = fakeExec(() =>
        reply(
          resolvedWith(
            policyRules(['no-restricted-imports'], {
              'no-restricted-imports': [
                'error',
                [
                  {
                    paths: ['child_process', 'node:child_process', 'commander'],
                  },
                ],
              ],
            })
          )
        )
      )
      const findings = await runLintSetupChecks(root, exec)
      assert.deepEqual(
        findings.map((f) => [
          f.id,
          f.message.match(/does not restrict (.*?)(?:; |\. Code)/)![1],
        ]),
        [
          ['lint-enforce-supervisor', 'execa, cross-spawn, shelljs'],
          [
            'lint-enforce-cli-commands',
            'yargs, minimist, node:util (parseArgs), util (parseArgs)',
          ],
        ]
      )
    } finally {
      await cleanup(root)
    }
  })

  test('importNames: restricting other names of node:util is not parseArgs, restricting the module is', () => {
    const wanted = activePolicyRules(policyLevels(undefined))[
      'no-restricted-imports'
    ]
    const only = (paths: unknown[]) => ['error', [{ paths }]]
    const missing = (paths: unknown[]) =>
      missingPolicyEntries('no-restricted-imports', only(paths), wanted).filter(
        (m) => m.startsWith('node:util')
      )
    assert.deepEqual(
      missing([{ name: 'node:util', importNames: ['promisify'] }]),
      ['node:util (parseArgs)']
    )
    assert.deepEqual(missing(['node:util']), [])
    assert.deepEqual(
      missing([{ name: 'node:util', importNames: ['parseArgs', 'promisify'] }]),
      []
    )
  })

  test('shared rules are merged across keys, strictest level wins, off keys add nothing', () => {
    const all = activePolicyRules(policyLevels(undefined)) as Record<
      string,
      unknown[]
    >
    const names = (
      all['no-restricted-imports']![1] as {
        paths: Array<{ name: string }>
      }
    ).paths.map((p) => p.name)
    assert.ok(['fs-extra', 'execa', 'yargs'].every((n) => names.includes(n)))
    assert.equal(all['no-restricted-properties']!.length, 1 + 16)
    assert.equal(all['no-restricted-imports']![0], 'error')

    const mixed = activePolicyRules(
      policyLevels({
        enforceContentService: 'warn',
        enforceVariablesService: 'off',
        enforceSupervisor: 'warn',
        enforceCliCommands: 'off',
        enforceThrowingQueries: 'off',
        enforceTypedErrors: 'off',
        enforcePermissionGate: 'off',
        enforceNoSessionGuard: 'off',
        enforceCardState: 'off',
        enforceFunctionStyle: 'off',
        enforceBlocks: 'off',
        enforceBlockLook: 'off',
      })
    ) as Record<string, unknown>
    assert.equal((mixed['no-restricted-imports'] as unknown[])[0], 'warn')
    assert.equal(mixed['typescript/no-require-imports'], 'warn')
    assert.equal((mixed['no-restricted-properties'] as unknown[]).length, 1 + 6)
    assert.deepEqual(
      activePolicyRules(
        policyLevels({
          enforceContentService: 'off',
          enforceVariablesService: 'off',
          enforceSupervisor: 'off',
          enforceCliCommands: 'off',
          enforceThrowingQueries: 'off',
          enforceTypedErrors: 'off',
          enforcePermissionGate: 'off',
          enforceNoSessionGuard: 'off',
          enforceCardState: 'off',
          enforceFunctionStyle: 'off',
          enforceBlocks: 'off',
          enforceBlockLook: 'off',
        })
      ),
      {}
    )
  })

  test('an override exempting files from a policy rule is accepted', async () => {
    const root = await makeApp()
    try {
      const { exec } = fakeExec(() =>
        reply(
          resolvedConfig({
            overrides: [
              {
                files: ['src/bootstrap.ts'],
                rules: { 'no-restricted-properties': 'off' },
              },
            ],
          })
        )
      )
      assert.deepEqual(await runLintSetupChecks(root, exec), [])
    } finally {
      await cleanup(root)
    }
  })

  test('not type-aware is reported unless the lint script passes --type-aware', async () => {
    const withoutOption = resolvedConfig({ typeAware: false })
    const off = await makeApp({ scripts: { lint: 'bun lint apps packages' } })
    const on = await makeApp({
      scripts: { lint: 'bun lint --type-aware apps packages' },
    })
    try {
      const { exec } = fakeExec(() => reply(withoutOption))
      const findings = await runLintSetupChecks(off, exec)
      assert.deepEqual(ids(findings), ['lint-type-aware-off'])
      assert.match(findings[0]!.fixHint, /typeAware = true/)
      assert.deepEqual(await runLintSetupChecks(on, exec), [])
    } finally {
      await cleanup(off)
      await cleanup(on)
    }
  })

  test('a config bun lint cannot resolve is reported, not passed', async () => {
    const root = await makeApp()
    try {
      const { exec } = fakeExec(() =>
        reply('', {
          code: 1,
          stderr:
            "Failed to parse lint configuration file.\n  x Both '.oxlintrc.json' and '.oxlintrc.jsonc' found",
        })
      )
      const findings = await runLintSetupChecks(root, exec)
      assert.deepEqual(ids(findings), ['lint-rule-missing'])
      assert.match(findings[0]!.message, /Failed to parse lint configuration/)
    } finally {
      await cleanup(root)
    }
  })

  test('validate.rules overrides severity or turns a finding off', async () => {
    const root = await makeApp({
      config: false,
      declared: ['oxlint'],
      pikkuConfig: {
        validate: {
          rules: {
            'lint-config-missing': 'warn',
            'lint-config-overridden': 'off',
          },
        },
      },
    })
    try {
      const { exec } = fakeExec(() => reply(resolvedConfig()))
      const findings = await runLintSetupChecks(root, exec)
      assert.deepEqual(
        findings.map((f) => [f.id, f.severity]),
        [['lint-config-missing', 'warn']]
      )
    } finally {
      await cleanup(root)
    }
  })
})

const diagnostic = (
  code: string,
  file: string,
  line: number,
  severity = 'error',
  message = 'Expected non-Promise value in a boolean conditional.'
) => ({
  message,
  code,
  severity,
  url: `https://oxc.rs/docs/${code}`,
  filename: file,
  labels: [{ span: { offset: 1, length: 2, line, column: 7 } }],
})

describe('lint run', () => {
  test('a clean run reports nothing', async () => {
    const root = await makeApp()
    try {
      const { exec } = fakeExec(() =>
        reply({ diagnostics: [], number_of_files: 3 })
      )
      assert.deepEqual(await runLintRun(root, exec), [])
    } finally {
      await cleanup(root)
    }
  })

  test('diagnostics become findings with file:line, rule and mapped severity', async () => {
    const root = await makeApp()
    try {
      const { exec } = fakeExec(() =>
        reply({
          number_of_files: 2,
          diagnostics: [
            diagnostic(
              'eslint(no-unused-vars)',
              'packages/functions/src/b.ts',
              9,
              'warning',
              'Variable is unused.'
            ),
            diagnostic(
              'typescript(no-misused-promises)',
              'packages/functions/src/webhook.ts',
              12
            ),
            diagnostic(
              'typescript(no-floating-promises)',
              'packages/functions/src/webhook.ts',
              20,
              'error',
              'Promises must be awaited, add void operator to ignore.'
            ),
          ],
        })
      )
      const findings = await runLintRun(root, exec)
      assert.deepEqual(
        findings.map((f) => [f.id, f.severity]),
        [
          ['lint-typescript-no-misused-promises', 'error'],
          ['lint-typescript-no-floating-promises', 'error'],
          ['lint-no-unused-vars', 'warn'],
        ]
      )
      const misused = findings[0]!
      assert.match(
        misused.message,
        /^packages\/functions\/src\/webhook\.ts:12:7 .*\(typescript\/no-misused-promises\)$/
      )
      assert.equal(
        misused.path,
        join(root, 'packages/functions/src/webhook.ts')
      )
      assert.match(misused.fixHint, /await/)
      // `void` silences the rule and leaves the bug; the finding says so.
      assert.match(findings[1]!.fixHint, /Do NOT .*void/)
    } finally {
      await cleanup(root)
    }
  })

  test('an empty catch is a required finding, ranked ahead of other errors', async () => {
    const root = await makeApp()
    try {
      const { exec } = fakeExec(() =>
        reply({
          number_of_files: 2,
          diagnostics: [
            diagnostic(
              'eslint(no-unused-vars)',
              'packages/functions/src/b.ts',
              9,
              'warning',
              'Variable is unused.'
            ),
            diagnostic(
              'eslint(no-debugger)',
              'packages/functions/src/b.ts',
              3,
              'error',
              '`debugger` statement is not allowed'
            ),
            diagnostic(
              'eslint(no-empty)',
              'packages/functions/src/c.ts',
              5,
              'error',
              'Unexpected empty block statements'
            ),
          ],
        })
      )
      const findings = await runLintRun(root, exec)
      assert.deepEqual(
        findings.map((f) => [f.id, f.severity]),
        [
          ['lint-no-empty', 'error'],
          ['lint-no-debugger', 'error'],
          ['lint-no-unused-vars', 'warn'],
        ]
      )
      assert.match(findings[0]!.fixHint, /Rethrow it, log it with context/)
    } finally {
      await cleanup(root)
    }
  })

  test('ts comments, any and blanket disables are required findings with a hint each', async () => {
    const root = await makeApp()
    try {
      const { exec } = fakeExec(() =>
        reply({
          number_of_files: 1,
          diagnostics: [
            diagnostic(
              'eslint(no-debugger)',
              'packages/functions/src/a.ts',
              1,
              'error',
              '`debugger` statement is not allowed'
            ),
            diagnostic(
              'typescript(ban-ts-comment)',
              'packages/functions/src/a.ts',
              2,
              'error',
              'Use "@ts-expect-error" instead of @ts-ignore'
            ),
            diagnostic(
              'typescript(no-explicit-any)',
              'packages/functions/src/a.ts',
              3,
              'error',
              'Unexpected `any`. Specify a different type.'
            ),
            diagnostic(
              'unicorn(no-abusive-eslint-disable)',
              'packages/functions/src/a.ts',
              4,
              'error',
              'Unexpected `eslint-disable` comment that does not specify any rules to disable.'
            ),
          ],
        })
      )
      const findings = await runLintRun(root, exec)
      assert.deepEqual(
        findings.map((f) => f.id),
        [
          'lint-typescript-ban-ts-comment',
          'lint-typescript-no-explicit-any',
          'lint-unicorn-no-abusive-eslint-disable',
          'lint-no-debugger',
        ]
      )
      assert.match(findings[0]!.fixHint, /@ts-expect-error -- reason/)
      assert.match(findings[1]!.fixHint, /`unknown` narrowed/)
      assert.match(
        findings[2]!.fixHint,
        /eslint-disable-next-line <rule> -- reason/
      )
    } finally {
      await cleanup(root)
    }
  })

  test('runs read-only, type-aware, JSON, over the project source directories minus generated output', async () => {
    const root = await makeApp({
      pikkuConfig: {
        base: 'packages/functions',
        outDir: 'packages/functions/.pikku',
        scaffold: { pikkuDir: 'packages/functions/src/scaffold' },
      },
    })
    await mkdir(join(root, 'packages/functions/test'), { recursive: true })
    try {
      const { exec, calls } = fakeExec(() =>
        reply({ diagnostics: [], number_of_files: 1 })
      )
      await runLintRun(root, exec)
      const call = calls[0]!
      assert.equal(call.file, process.execPath)
      assert.equal(call.cwd, root)
      assert.ok(call.args.includes('--type-aware'))
      assert.deepEqual(call.args.slice(2, 4), ['--type-aware', '--format'])
      assert.ok(
        !call.args.some((a) => a.startsWith('--fix')),
        'bun lint is never run with a --fix flag'
      )
      const patterns = call.args.flatMap((a, i) =>
        call.args[i - 1] === '--ignore-pattern' ? [a] : []
      )
      for (const p of [
        '**/*.gen.ts',
        '**/.pikku/**',
        '**/node_modules/**',
        '**/dist/**',
        'packages/functions/src/scaffold/**',
        'packages/functions/.pikku/**',
      ]) {
        assert.ok(patterns.includes(p), `ignores ${p}`)
      }
      assert.deepEqual(call.args.slice(-1), ['.'])
    } finally {
      await cleanup(root)
    }
  })

  test('lintRunArgs never contains a --fix flag, whatever the project', () => {
    const args = lintRunArgs(
      {
        srcDirs: ['/a/src'],
        scaffoldDir: '/a/src/scaffold',
        outDir: '/a/.pikku',
      },
      '/a'
    )
    assert.deepEqual(
      args.filter((a) => /fix/i.test(a)),
      []
    )
  })

  test('output is capped: 50 findings plus one summary, errors first', async () => {
    const root = await makeApp()
    try {
      const diagnostics = [
        ...Array.from({ length: 40 }, (_, i) =>
          diagnostic(
            'eslint(no-unused-vars)',
            'packages/functions/src/w.ts',
            i + 1,
            'warning'
          )
        ),
        ...Array.from({ length: 30 }, (_, i) =>
          diagnostic(
            'typescript(no-misused-promises)',
            'packages/functions/src/e.ts',
            i + 1
          )
        ),
      ]
      const { exec } = fakeExec(() =>
        reply({ diagnostics, number_of_files: 2 })
      )
      const findings = await runLintRun(root, exec)
      assert.equal(findings.length, LINT_MAX_FINDINGS + 1)
      assert.equal(
        findings.slice(0, 30).every((f) => f.severity === 'error'),
        true
      )
      const summary = findings.at(-1)!
      assert.equal(summary.id, 'lint-more-findings')
      assert.match(summary.message, /^20 more lint findings not shown/)
    } finally {
      await cleanup(root)
    }
  })

  test('a crash without JSON is one finding carrying stderr', async () => {
    const root = await makeApp()
    try {
      const { exec } = fakeExec(() =>
        reply('', {
          code: 2,
          stderr: 'lint-tsgolint: no tsconfig found\nmore',
        })
      )
      const findings = await runLintRun(root, exec)
      assert.deepEqual(ids(findings), ['lint-run-failed'])
      assert.equal(findings[0]!.severity, 'error')
      assert.match(findings[0]!.message, /exit 2.*no tsconfig found/)
    } finally {
      await cleanup(root)
    }
  })

  test('a timeout is reported and the configured timeout is used', async () => {
    const root = await makeApp({
      pikkuConfig: { validate: { lint: { timeoutSeconds: 7 } } },
    })
    try {
      const { exec, calls } = fakeExec(() =>
        reply('', { code: null, timedOut: true })
      )
      const findings = await runLintRun(root, exec)
      assert.equal(calls[0]!.timeoutMs, 7000)
      assert.deepEqual(ids(findings), ['lint-run-failed'])
      assert.match(findings[0]!.message, /did not finish within 7s/)
      assert.match(findings[0]!.fixHint, /timeoutSeconds/)
    } finally {
      await cleanup(root)
    }
  })

  test('the default timeout applies when none is configured', async () => {
    const root = await makeApp()
    try {
      const { exec, calls } = fakeExec(() =>
        reply({ diagnostics: [], number_of_files: 1 })
      )
      await runLintRun(root, exec)
      assert.equal(calls[0]!.timeoutMs, 300_000)
    } finally {
      await cleanup(root)
    }
  })

  test("validate.rules['lint-run'] = 'off' skips the run", async () => {
    const root = await makeApp({
      pikkuConfig: { validate: { rules: { 'lint-run': 'off' } } },
    })
    try {
      const { exec, calls } = fakeExec(() => reply({ diagnostics: [] }))
      assert.deepEqual(await runLintRun(root, exec), [])
      assert.equal(calls.length, 0)
    } finally {
      await cleanup(root)
    }
  })

  test('validate.rules applies to an individual diagnostic id', async () => {
    const root = await makeApp({
      pikkuConfig: {
        validate: {
          rules: {
            'lint-no-unused-vars': 'off',
            'lint-typescript-no-misused-promises': 'warn',
          },
        },
      },
    })
    try {
      const { exec } = fakeExec(() =>
        reply({
          number_of_files: 1,
          diagnostics: [
            diagnostic(
              'eslint(no-unused-vars)',
              'packages/functions/src/a.ts',
              1,
              'warning'
            ),
            diagnostic(
              'typescript(no-misused-promises)',
              'packages/functions/src/a.ts',
              2
            ),
          ],
        })
      )
      const findings = await runLintRun(root, exec)
      assert.deepEqual(
        findings.map((f) => [f.id, f.severity]),
        [['lint-typescript-no-misused-promises', 'warn']]
      )
    } finally {
      await cleanup(root)
    }
  })

  test('linting zero files is flagged', async () => {
    const root = await makeApp()
    try {
      const { exec } = fakeExec(() =>
        reply({ diagnostics: [], number_of_files: 0 })
      )
      const findings = await runLintRun(root, exec)
      assert.deepEqual(ids(findings), ['lint-no-files-linted'])
      assert.equal(findings[0]!.severity, 'warn')
    } finally {
      await cleanup(root)
    }
  })

  test('a monorepo lints from the config directory with absolute source paths', async () => {
    const root = await mkdtemp(join(tmpdir(), 'pikku-lint-ws-'))
    try {
      await write(
        root,
        'package.json',
        JSON.stringify({
          workspaces: ['apps/*'],
        })
      )
      await write(root, 'bunfig.toml', '[lint]\n')
      await write(root, 'apps/site/package.json', '{"name":"site"}')
      await write(root, 'apps/site/src/a.ts', 'export {}\n')
      await write(root, 'apps/site/pikku.config.json', JSON.stringify({}))
      const { exec, calls } = fakeExec(() =>
        reply({
          number_of_files: 1,
          diagnostics: [
            diagnostic(
              'typescript(no-misused-promises)',
              'apps/site/src/a.ts',
              3
            ),
          ],
        })
      )
      const findings = await runLintRun(join(root, 'apps/site'), exec)
      assert.equal(calls[0]!.cwd, root)
      assert.equal(calls[0]!.args.at(-1), 'apps/site')
      assert.equal(findings[0]!.path, join(root, 'apps/site/src/a.ts'))
      assert.match(findings[0]!.message, /^src\/a\.ts:3:7 /)
    } finally {
      await cleanup(root)
    }
  })
})

const STRICT_RESOLVED_RULES: Record<string, unknown> = Object.fromEntries(
  Object.entries(LINT_STRICT_RULES)
    .filter(([, level]) => level !== 'off')
    .map(([rule, level]) => [rule, level === 'error' ? 'error' : 'warn'])
)
const strictResolved = (over: Record<string, unknown> = {}) => {
  const base = resolvedConfig({
    plugins: ['unicorn', 'typescript', 'oxc', 'import'],
  })
  return {
    ...base,
    rules: { ...base.rules, ...STRICT_RESOLVED_RULES },
    overrides: strictOverrides(),
    ...over,
  }
}
const strictApp = () => makeApp({ pikkuConfig: { lint: { strict: true } } })

describe('lint.strict', () => {
  test('is not checked while it is unset', async () => {
    const root = await makeApp()
    try {
      const { exec } = fakeExec(() => reply(resolvedConfig()))
      assert.deepEqual(await runLintSetupChecks(root, exec), [])
    } finally {
      await cleanup(root)
    }
  })

  test('a config holding the preset, with its overrides, is clean', async () => {
    const root = await strictApp()
    try {
      const { exec } = fakeExec(() => reply(strictResolved()))
      assert.deepEqual(await runLintSetupChecks(root, exec), [])
    } finally {
      await cleanup(root)
    }
  })

  test('a missing error rule, a warn rule turned off and a missing plugin are reported', async () => {
    const root = await strictApp()
    try {
      const resolved = strictResolved()
      delete (resolved.rules as Record<string, unknown>)['eqeqeq']
      ;(resolved.rules as Record<string, unknown>)['no-console'] = 'off'
      ;(resolved.rules as Record<string, unknown>)[
        'typescript/await-thenable'
      ] = 'warn'
      const { exec } = fakeExec(() =>
        reply({ ...resolved, plugins: ['typescript', 'unicorn'] })
      )
      const findings = await runLintSetupChecks(root, exec)
      const f = findings.find((x) => x.id === 'lint-strict')!
      assert.equal(f.severity, 'error')
      assert.match(f.message, /eqeqeq: not enabled/)
      assert.match(f.message, /no-console: set to "off"/)
      assert.match(
        f.message,
        /await-thenable: set to "warn", it must be at least "error"/
      )
      assert.match(f.fixHint, /pikku enable lint --strict/)
    } finally {
      await cleanup(root)
    }
  })

  test('a warn-level rule at error satisfies the preset', async () => {
    const root = await strictApp()
    try {
      const resolved = strictResolved()
      ;(resolved.rules as Record<string, unknown>)['no-console'] = 'error'
      const { exec } = fakeExec(() => reply(resolved))
      assert.deepEqual(await runLintSetupChecks(root, exec), [])
    } finally {
      await cleanup(root)
    }
  })

  test('the test-file override of no-floating-promises is accepted only when strict', async () => {
    const withOverride = {
      overrides: [
        {
          files: LINT_STRICT_TEST_FILES,
          rules: { 'typescript/no-floating-promises': 'off' },
        },
      ],
    }
    const strict = await strictApp()
    const plain = await makeApp()
    try {
      const a = await runLintSetupChecks(
        strict,
        fakeExec(() => reply(strictResolved(withOverride))).exec
      )
      assert.deepEqual(a, [])
      const b = await runLintSetupChecks(
        plain,
        fakeExec(() => reply(resolvedConfig(withOverride))).exec
      )
      assert.ok(ids(b).includes('lint-rule-missing'))
    } finally {
      await cleanup(strict)
      await cleanup(plain)
    }
  })

  test('an override that turns no-floating-promises off for source files is still reported', async () => {
    const root = await strictApp()
    try {
      const { exec } = fakeExec(() =>
        reply(
          strictResolved({
            overrides: [
              {
                files: ['src/**'],
                rules: { 'typescript/no-floating-promises': 'off' },
              },
            ],
          })
        )
      )
      assert.ok(
        ids(await runLintSetupChecks(root, exec)).includes('lint-rule-missing')
      )
    } finally {
      await cleanup(root)
    }
  })

  test('no-await-in-loop findings point at mapConcurrent and the inline disable', async () => {
    const root = await strictApp()
    try {
      const { exec } = fakeExec(() =>
        reply({
          number_of_files: 1,
          diagnostics: [
            {
              message: 'Unexpected await inside a loop.',
              code: 'eslint(no-await-in-loop)',
              severity: 'warning',
              filename: 'packages/functions/src/index.ts',
              labels: [{ span: { line: 3, column: 5 } }],
            },
          ],
        })
      )
      const findings = await runLintRun(root, exec)
      const f = findings.find((x) => x.id === 'lint-no-await-in-loop')!
      assert.equal(f.severity, 'warn')
      assert.match(f.fixHint, /mapConcurrent/)
      assert.match(
        f.fixHint,
        /eslint-disable-next-line no-await-in-loop -- reason/
      )
    } finally {
      await cleanup(root)
    }
  })
})

/** The real thing: `bun lint` needs nothing installed. */
const writeBunfig = (root: string, lint: unknown) =>
  write(root, 'bunfig.toml', stringifyToml({ lint }))

describe('the run against bun lint', () => {
  const buildApp = async () => {
    const root = await mkdtemp(join(tmpdir(), 'pikku-lint-real-'))
    await linkCli(root)
    await write(root, 'package.json', JSON.stringify({ name: 'app' }))
    await write(
      root,
      'tsconfig.json',
      JSON.stringify({
        compilerOptions: {
          strict: true,
          target: 'es2022',
          module: 'esnext',
          moduleResolution: 'bundler',
          noEmit: true,
        },
        include: ['src'],
      })
    )
    await write(root, 'pikku.config.json', JSON.stringify({}))
    await writeBunfig(root, newLintConfig())
    await write(
      root,
      'src/webhook.ts',
      [
        'declare function verify(sig: string): Promise<boolean>',
        'export const handle = async (sig: string) => {',
        "  if (!verify(sig)) return 'rejected'",
        '  verify(sig)',
        "  return 'ok'",
        '}',
        '',
      ].join('\n')
    )
    // Generated output must not be reported.
    await write(
      root,
      'src/scaffold/x.gen.ts',
      'declare function v(): Promise<boolean>\nexport async function g() { if (!v()) return }\n'
    )
    return root
  }

  test('setup passes and `if (!verify(sig))` is a no-misused-promises finding', async () => {
    const root = await buildApp()
    try {
      assert.deepEqual(await runLintSetupChecks(root), [])
      const findings = await runLintRun(root)
      assert.deepEqual(findings.map((f) => f.id).sort(), [
        'lint-typescript-no-floating-promises',
        'lint-typescript-no-misused-promises',
      ])
      const misused = findings.find(
        (f) => f.id === 'lint-typescript-no-misused-promises'
      )!
      assert.equal(misused.severity, 'error')
      assert.match(misused.message, /^src\/webhook\.ts:3:/)
      assert.ok(findings.every((f) => !f.path.includes('.gen.')))
    } finally {
      await cleanup(root)
    }
  })

  test('@ts-ignore, any and a blanket disable are findings in source and tests, not in generated output', async () => {
    const root = await buildApp()
    const silenced = [
      '// @ts-ignore',
      'export const n: number = "x"',
      'export const loose = (v: any) => v',
      '',
    ].join('\n')
    try {
      await write(root, 'src/silenced.ts', silenced)
      await write(root, 'src/silenced.test.ts', silenced)
      await write(root, 'src/blanket.ts', '/* eslint-disable */\nexport {}\n')
      await write(root, 'src/scaffold/y.gen.ts', silenced)
      assert.deepEqual(await runLintSetupChecks(root), [])
      const findings = (await runLintRun(root)).filter((f) =>
        /ban-ts-comment|no-explicit-any|no-abusive/.test(f.id)
      )
      assert.deepEqual(
        findings.map((f) => `${f.id} ${f.message.split(' ')[0]}`).sort(),
        [
          'lint-typescript-ban-ts-comment src/silenced.test.ts:1:1',
          'lint-typescript-ban-ts-comment src/silenced.ts:1:1',
          'lint-typescript-no-explicit-any src/silenced.test.ts:3:26',
          'lint-typescript-no-explicit-any src/silenced.ts:3:26',
          'lint-unicorn-no-abusive-eslint-disable src/blanket.ts:1:0',
        ]
      )
    } finally {
      await cleanup(root)
    }
  })

  test('fs and process.env are findings outside tests and allowed inside them', async () => {
    const root = await buildApp()
    try {
      const source = [
        "import type { Stats } from 'node:fs'",
        "import { readFile } from 'node:fs/promises'",
        'export type S = Stats',
        'export const port = process.env.PORT',
        "export const read = () => readFile('x')",
        '',
      ].join('\n')
      await write(root, 'src/reads.ts', source)
      await write(root, 'src/reads.test.ts', source)
      assert.deepEqual(await runLintSetupChecks(root), [])
      // the other type-aware rules Bun adds by default only warn here
      const findings = (await runLintRun(root)).filter(
        (f) => f.path.includes('reads') && f.severity === 'error'
      )
      assert.deepEqual(findings.map((f) => f.message.split(' ')[0]).sort(), [
        'src/reads.ts:2:1',
        'src/reads.ts:4:21',
      ])
    } finally {
      await cleanup(root)
    }
  })

  test('a repo with the rules off fails setup', async () => {
    const root = await buildApp()
    try {
      await write(root, 'bunfig.toml', '[lint]\n')
      const findings = await runLintSetupChecks(root)
      assert.ok(findings.some((f) => f.id === 'lint-rule-missing'))
      assert.ok(findings.some((f) => f.id === 'lint-type-aware-off'))
    } finally {
      await cleanup(root)
    }
  })

  test('the strict preset: loops warn outside workflows, test files may float promises', async () => {
    const root = await buildApp()
    try {
      await writeBunfig(root, newLintConfig(undefined, true))
      await write(
        root,
        'pikku.config.json',
        JSON.stringify({ lint: { strict: true } })
      )
      const loop = [
        'declare function f(n: number): Promise<number>',
        'export const g = async (xs: number[]) => {',
        '  for (const x of xs) await f(x)',
        '}',
        '',
      ].join('\n')
      const floating =
        'declare function f(): Promise<number>\nexport const t = () => { f() }\n'
      await write(root, 'src/webhook.ts', 'export {}\n')
      await write(root, 'src/loop.ts', loop)
      await write(root, 'src/loop.workflow.ts', loop)
      await write(root, 'src/float.assert.ts', floating)
      await write(root, 'src/float.ts', floating)
      assert.deepEqual(await runLintSetupChecks(root), [])
      const findings = (await runLintRun(root)).map(
        (f) => `${f.id} ${f.message.split(' ')[0]!.split(':')[0]}`
      )
      assert.deepEqual(findings.sort(), [
        'lint-no-await-in-loop src/loop.ts',
        'lint-typescript-no-floating-promises src/float.ts',
      ])
    } finally {
      await cleanup(root)
    }
  })
})

describe('bun lint', () => {
  test('is run with the arguments that skip the app lint script', async () => {
    const root = await makeApp()
    try {
      const { exec, calls } = fakeExec(() => reply(resolvedConfig()))
      assert.deepEqual(await runLintSetupChecks(root, exec), [])
      assert.equal(calls[0]!.file, process.execPath)
      assert.deepEqual(calls[0]!.args.slice(0, 3), [
        ...LINT_ARGS,
        '--print-config',
      ])
      const run = fakeExec(() => reply({ diagnostics: [], number_of_files: 1 }))
      assert.deepEqual(await runLintRun(root, run.exec), [])
      assert.deepEqual(run.calls[0]!.args.slice(0, 3), [
        ...LINT_ARGS,
        '--type-aware',
      ])
    } finally {
      await cleanup(root)
    }
  })

  for (const file of ['.oxlintrc.json', 'eslint.config.js']) {
    test(`${file} overrides bunfig.toml, so it is refused`, async () => {
      const root = await makeApp()
      try {
        await write(root, file, '{}')
        const { exec } = fakeExec(() => reply(resolvedConfig()))
        assert.deepEqual(ids(await runLintSetupChecks(root, exec)), [
          'lint-config-overridden',
        ])
      } finally {
        await cleanup(root)
      }
    })
  }

  test('an oxlint dependency overrides bunfig.toml, so it is refused', async () => {
    const root = await makeApp({ declared: ['oxlint'] })
    try {
      const { exec } = fakeExec(() => reply(resolvedConfig()))
      assert.deepEqual(ids(await runLintSetupChecks(root, exec)), [
        'lint-config-overridden',
      ])
    } finally {
      await cleanup(root)
    }
  })

  test("the app's own lint script is never run in its place", async () => {
    const root = await makeApp({
      scripts: { lint: 'touch HIJACKED' },
    })
    try {
      await writeBunfig(root, newLintConfig())
      assert.deepEqual(await setupChecks(root), [])
      assert.deepEqual(await runLintRun(root), [])
      assert.equal(existsSync(join(root, 'HIJACKED')), false)
    } finally {
      await cleanup(root)
    }
  })

  test('a required rule switched off in bunfig.toml is refused', async () => {
    const root = await makeApp({})
    try {
      await writeBunfig(root, {
        typeAware: true,
        rules: { ...(newLintConfig().rules as object), 'no-empty': 'off' },
        plugins: ['@pikku/cli/lint'],
      })
      const findings = await setupChecks(root)
      assert.deepEqual(ids(findings), ['lint-rule-missing'])
      assert.match(findings[0]!.message, /no-empty/)
    } finally {
      await cleanup(root)
    }
  })
})
