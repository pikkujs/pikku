import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { dirname, join, resolve } from 'node:path'
import { describe, test } from 'node:test'
import { newOxlintConfig } from '../../../src/functions/validate/oxlint-enable.js'
import {
  OXLINT_REQUIRED_RULES,
  OXLINT_STRICT_RULES,
  OXLINT_STRICT_TEST_FILES,
  strictOverrides,
  OXLINT_MAX_FINDINGS,
  activePolicyRules,
  missingPolicyEntries,
  policyLevels,
  oxlintRunArgs,
  LINT_COMMAND,
  bunLinter,
  runOxlintRun as lintRun,
  runOxlintSetupChecks as setupChecks,
  type ExecResult,
  type Linter,
  type OxlintExec,
} from '../../../src/functions/validate/oxlint-checks.js'

/** The checks as they run on Node, with the app's own oxlint; the `bun lint` tests name theirs. */
const runOxlintSetupChecks = (
  root: string,
  exec?: OxlintExec,
  platform = false
) => setupChecks(root, exec, platform, null)
const runOxlintRun = (root: string, exec?: OxlintExec) =>
  lintRun(root, exec, null)

const write = async (root: string, rel: string, contents: string) => {
  const path = join(root, rel)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, contents, 'utf8')
}

type AppOptions = {
  installed?: boolean
  tsgolint?: boolean
  declared?: string[]
  config?: boolean
  scripts?: Record<string, string>
  pikkuConfig?: Record<string, unknown>
  lockfile?: string
}

/** An app project: pikku.config.json, a root package.json, optionally oxlint. */
/** The app's `@pikku/cli`, which its `jsPlugins` entry resolves through. */
const linkCli = async (root: string) => {
  await mkdir(join(root, 'node_modules/@pikku'), { recursive: true })
  await symlink(
    fileURLToPath(new URL('../../..', import.meta.url)),
    join(root, 'node_modules/@pikku/cli')
  )
}

const makeApp = async (opts: AppOptions = {}) => {
  const {
    installed = true,
    tsgolint = true,
    declared = ['oxlint', 'oxlint-tsgolint'],
    config = true,
    scripts = {},
    pikkuConfig = {},
    lockfile = 'bun.lock',
  } = opts
  const root = await mkdtemp(join(tmpdir(), 'pikku-oxlint-'))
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
  if (installed) await write(root, 'node_modules/.bin/oxlint', '')
  if (tsgolint)
    await write(root, 'node_modules/oxlint-tsgolint/package.json', '{}')
  if (config) await write(root, '.oxlintrc.json', '{}')
  return root
}

/** What `--print-config` prints for a rule: `deny`, with the options one level down. */
const printed = (value: unknown): unknown =>
  Array.isArray(value) ? ['deny', value.slice(1)] : 'deny'

const REQUIRED_DENY: Record<string, unknown> = Object.fromEntries(
  OXLINT_REQUIRED_RULES.map((rule) => [rule, 'deny'])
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
  const { rules, plugins, ...rest } = over as {
    rules?: Record<string, unknown>
    plugins?: string[]
  }
  return {
    plugins: plugins ?? ['unicorn', 'typescript', 'oxc'],
    rules: {
      ...RESOLVED_POLICY_RULES,
      ...(rules ?? REQUIRED_DENY),
    },
    options: { typeAware: true },
    overrides: [],
    ...rest,
  }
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
): { exec: OxlintExec; calls: Call[] } => {
  const calls: Call[] = []
  return {
    calls,
    exec: async (file, args, opts) => {
      const call = { file, args, ...opts }
      calls.push(call)
      return handler(call)
    },
  }
}

const cleanup = (root: string) => rm(root, { recursive: true, force: true })
const ids = (findings: Array<{ id: string }>) => findings.map((f) => f.id)

describe('oxlint setup checks', () => {
  test('a configured, type-aware app is clean', async () => {
    const root = await makeApp()
    try {
      const { exec, calls } = fakeExec(() => reply(resolvedConfig()))
      assert.deepEqual(await runOxlintSetupChecks(root, exec), [])
      // The app's own oxlint, run from the directory holding the config.
      assert.equal(calls[0]!.file, join(root, 'node_modules/.bin/oxlint'))
      assert.deepEqual(calls[0]!.args, ['--print-config'])
      assert.equal(calls[0]!.cwd, root)
    } finally {
      await cleanup(root)
    }
  })

  test('nothing installed or declared reports both packages', async () => {
    const root = await makeApp({
      installed: false,
      tsgolint: false,
      declared: [],
      config: false,
    })
    try {
      const { exec } = fakeExec(() => reply(resolvedConfig()))
      const findings = await runOxlintSetupChecks(root, exec)
      const f = findings.find((x) => x.id === 'oxlint-not-installed')!
      assert.equal(f.severity, 'error')
      assert.match(f.message, /oxlint is not in dependencies/)
      assert.match(f.message, /oxlint-tsgolint is not in dependencies/)
      assert.match(f.fixHint, /bun add -d oxlint oxlint-tsgolint/)
      assert.equal(f.path, join(root, 'package.json'))
      assert.ok(ids(findings).includes('oxlint-config-missing'))
    } finally {
      await cleanup(root)
    }
  })

  test('declared but not installed says to run the install', async () => {
    const root = await makeApp({ installed: false, tsgolint: false })
    try {
      const { exec } = fakeExec(() => reply(resolvedConfig()))
      const findings = await runOxlintSetupChecks(root, exec)
      const f = findings.find((x) => x.id === 'oxlint-not-installed')!
      assert.match(f.message, /oxlint is declared but not installed/)
      assert.match(f.message, /oxlint-tsgolint is declared but not installed/)
    } finally {
      await cleanup(root)
    }
  })

  test('only oxlint-tsgolint missing names only that package', async () => {
    const root = await makeApp({
      tsgolint: false,
      declared: ['oxlint'],
      lockfile: 'yarn.lock',
    })
    try {
      const { exec } = fakeExec(() => reply(resolvedConfig()))
      const findings = await runOxlintSetupChecks(root, exec)
      const f = findings.find((x) => x.id === 'oxlint-not-installed')!
      assert.doesNotMatch(f.message, /[(;] oxlint is /)
      assert.match(f.fixHint, /yarn add -D oxlint-tsgolint$/m)
    } finally {
      await cleanup(root)
    }
  })

  test('no config file reports oxlint-config-missing with the snippet', async () => {
    const root = await makeApp({ config: false })
    try {
      const { exec, calls } = fakeExec(() => reply(resolvedConfig()))
      const findings = await runOxlintSetupChecks(root, exec)
      assert.deepEqual(ids(findings), ['oxlint-config-missing'])
      assert.match(
        findings[0]!.fixHint,
        /"typescript\/no-misused-promises": "error"/
      )
      assert.match(findings[0]!.fixHint, /"typeAware": true/)
      assert.equal(calls.length, 0)
    } finally {
      await cleanup(root)
    }
  })

  test('a rule at warn, or absent, is oxlint-rule-missing', async () => {
    const root = await makeApp()
    try {
      const { exec } = fakeExec(() =>
        reply(
          resolvedConfig({
            rules: { 'typescript/no-floating-promises': 'warn' },
          })
        )
      )
      const findings = await runOxlintSetupChecks(root, exec)
      assert.deepEqual(ids(findings), ['oxlint-rule-missing'])
      const f = findings[0]!
      assert.match(f.message, /no-floating-promises: set to "warn"/)
      assert.match(f.message, /no-misused-promises: not enabled/)
      assert.equal(f.path, join(root, '.oxlintrc.json'))
    } finally {
      await cleanup(root)
    }
  })

  test('the typescript plugin being off makes the rules missing', async () => {
    const root = await makeApp()
    try {
      const { exec } = fakeExec(() =>
        reply(resolvedConfig({ plugins: ['react'] }))
      )
      const findings = await runOxlintSetupChecks(root, exec)
      assert.deepEqual(ids(findings), ['oxlint-rule-missing'])
      assert.match(
        findings[0]!.message,
        /"typescript" plugin is not in "plugins"/
      )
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
                rules: { 'typescript/no-floating-promises': 'allow' },
              },
            ],
          })
        )
      )
      const findings = await runOxlintSetupChecks(root, exec)
      assert.deepEqual(ids(findings), ['oxlint-rule-missing'])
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
                'deny',
                { checksConditionals: false },
              ],
              'typescript/no-floating-promises': 'deny',
            },
          })
        )
      )
      const findings = await runOxlintSetupChecks(root, exec)
      assert.deepEqual(ids(findings), ['oxlint-rule-missing'])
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
                'deny',
                [{ checksConditionals: false }],
              ],
              'typescript/no-floating-promises': 'deny',
              'no-empty': 'deny',
            },
          })
        )
      )
      const findings = await runOxlintSetupChecks(root, exec)
      assert.deepEqual(ids(findings), ['oxlint-rule-missing'])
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
              'typescript/no-misused-promises': 'deny',
              'typescript/no-floating-promises': 'deny',
              'no-empty': ['deny', [{ allowEmptyCatch: true }]],
            },
          })
        )
      )
      const findings = await runOxlintSetupChecks(root, exec)
      assert.deepEqual(ids(findings), ['oxlint-rule-missing'])
      assert.match(
        findings[0]!.message,
        /no-empty: "allowEmptyCatch" is true, so an empty `catch \{\}` is not reported/
      )
    } finally {
      await cleanup(root)
    }
  })

  test('a plugins list without unicorn names the plugin, not just a missing rule', async () => {
    const root = await makeApp()
    try {
      const { exec } = fakeExec(() =>
        reply(
          resolvedConfig({
            plugins: ['typescript', 'react'],
            rules: {
              ...REQUIRED_DENY,
              // oxlint drops a rule whose plugin is off from --print-config
              'unicorn/no-abusive-eslint-disable': undefined,
            },
          })
        )
      )
      const findings = await runOxlintSetupChecks(root, exec)
      assert.deepEqual(ids(findings), ['oxlint-rule-missing'])
      assert.match(
        findings[0]!.message,
        /unicorn\/no-abusive-eslint-disable: the "unicorn" plugin is not in "plugins" \(typescript, react\), and setting "plugins" replaces oxlint's defaults/
      )
      assert.match(findings[0]!.fixHint, /keep "typescript" and "unicorn"/)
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
      const findings = await runOxlintSetupChecks(root, exec)
      assert.deepEqual(ids(findings), ['oxlint-rule-missing'])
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
                'deny',
                [
                  {
                    'ts-ignore': 'allow-with-description',
                    'ts-nocheck': false,
                    'ts-expect-error': false,
                  },
                ],
              ],
              'typescript/no-explicit-any': [
                'deny',
                [{ ignoreRestArgs: true }],
              ],
            },
          })
        )
      )
      const findings = await runOxlintSetupChecks(root, exec)
      assert.deepEqual(ids(findings), ['oxlint-rule-missing'])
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
                'deny',
                [
                  {
                    'ts-ignore': true,
                    'ts-nocheck': true,
                    'ts-expect-error': 'allow-with-description',
                  },
                ],
              ],
              'typescript/no-explicit-any': [
                'deny',
                [{ ignoreRestArgs: false, fixToUnknown: true }],
              ],
            },
          })
        )
      )
      assert.deepEqual(await runOxlintSetupChecks(root, exec), [])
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
                  'typescript/no-explicit-any': 'allow',
                  'typescript/ban-ts-comment': [
                    'deny',
                    [{ 'ts-ignore': false }],
                  ],
                  'unicorn/no-abusive-eslint-disable': 'warn',
                },
              },
            ],
          })
        )
      )
      const findings = await runOxlintSetupChecks(root, exec)
      assert.deepEqual(ids(findings), ['oxlint-rule-missing'])
      const { message } = findings[0]!
      assert.match(
        message,
        /no-explicit-any: an override for \["\*\*\/\*\.test\.ts"\] sets it to "allow"/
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
              'typescript/no-misused-promises': 'deny',
              'typescript/no-floating-promises': 'deny',
            },
          })
        )
      )
      const findings = await runOxlintSetupChecks(root, exec)
      assert.deepEqual(ids(findings), ['oxlint-rule-missing'])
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
      options: { typeAware: true },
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
          enforceBlocks: 'off',
          enforceBlockLook: 'off',
        },
      },
    })
    try {
      const findings = await runOxlintSetupChecks(
        enforced,
        fakeExec(() => reply(bare)).exec
      )
      assert.deepEqual(
        findings.map((f) => [f.id, f.severity]),
        [
          ['oxlint-enforce-content-service', 'error'],
          ['oxlint-enforce-variables-service', 'error'],
          ['oxlint-enforce-supervisor', 'error'],
          ['oxlint-enforce-cli-commands', 'error'],
          ['oxlint-enforce-throwing-queries', 'error'],
          ['oxlint-enforce-typed-errors', 'error'],
          ['oxlint-enforce-permission-gate', 'error'],
          ['oxlint-enforce-no-session-guard', 'error'],
          ['oxlint-enforce-blocks', 'error'],
          ['oxlint-enforce-block-look', 'warn'],
        ]
      )
      assert.match(findings[0]!.fixHint, /"enforceContentService": "off"/)
      assert.match(findings[3]!.fixHint, /"enforceCliCommands": "off"/)

      const relaxed = await runOxlintSetupChecks(
        warned,
        fakeExec(() => reply(bare)).exec
      )
      assert.deepEqual(
        relaxed.map((f) => [f.id, f.severity]),
        [['oxlint-enforce-content-service', 'warn']]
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
              'no-restricted-imports': ['deny', [{ paths: ['fs'] }]],
            })
          )
        )
      )
      const findings = await runOxlintSetupChecks(root, exec)
      assert.deepEqual(ids(findings), ['oxlint-enforce-content-service'])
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
              'node/no-process-env': 'deny',
            },
          })
        )
      )
      const findings = await runOxlintSetupChecks(root, exec)
      assert.deepEqual(ids(findings), [
        'oxlint-enforce-variables-service',
        'oxlint-enforce-supervisor',
        'oxlint-enforce-cli-commands',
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
                'deny',
                [
                  { object: 'process', property: 'argv' },
                  { object: 'Bun', property: 'spawn' },
                ],
              ],
            })
          )
        )
      )
      const findings = await runOxlintSetupChecks(root, exec)
      assert.deepEqual(
        findings.map((f) => [
          f.id,
          f.message.match(/does not restrict (.*?)(?:; |\. Code)/)![1],
        ]),
        [
          [
            'oxlint-enforce-variables-service',
            'process.env, globalThis.process, global.process, self.process',
          ],
          [
            'oxlint-enforce-supervisor',
            'Bun.spawnSync, Bun.$, globalThis.Bun, global.Bun, self.Bun',
          ],
          [
            'oxlint-enforce-cli-commands',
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
                'deny',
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
      const findings = await runOxlintSetupChecks(root, exec)
      assert.deepEqual(
        findings.map((f) => [
          f.id,
          f.message.match(/does not restrict (.*?)(?:; |\. Code)/)![1],
        ]),
        [
          [
            'oxlint-enforce-variables-service',
            'globalThis.process, global.process, self.process',
          ],
          ['oxlint-enforce-supervisor', 'globalThis.Bun, global.Bun, self.Bun'],
          [
            'oxlint-enforce-cli-commands',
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
                'deny',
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
      const findings = await runOxlintSetupChecks(root, exec)
      assert.deepEqual(
        findings.map((f) => [
          f.id,
          f.message.match(/does not restrict (.*?)(?:; |\. Code)/)![1],
        ]),
        [
          ['oxlint-enforce-supervisor', 'execa, cross-spawn, shelljs'],
          [
            'oxlint-enforce-cli-commands',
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
    const only = (paths: unknown[]) => ['deny', [{ paths }]]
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
                rules: { 'no-restricted-properties': 'allow' },
              },
            ],
          })
        )
      )
      assert.deepEqual(await runOxlintSetupChecks(root, exec), [])
    } finally {
      await cleanup(root)
    }
  })

  test('not type-aware is reported unless the lint script passes --type-aware', async () => {
    const withoutOption = resolvedConfig({ options: null })
    const off = await makeApp({ scripts: { lint: 'oxlint apps packages' } })
    const on = await makeApp({
      scripts: { lint: 'oxlint --type-aware apps packages' },
    })
    try {
      const { exec } = fakeExec(() => reply(withoutOption))
      const findings = await runOxlintSetupChecks(off, exec)
      assert.deepEqual(ids(findings), ['oxlint-type-aware-off'])
      assert.match(findings[0]!.fixHint, /"typeAware": true/)
      assert.match(findings[0]!.fixHint, /--type-aware/)
      assert.deepEqual(await runOxlintSetupChecks(on, exec), [])
    } finally {
      await cleanup(off)
      await cleanup(on)
    }
  })

  test('a config oxlint cannot resolve is reported, not passed', async () => {
    const root = await makeApp()
    try {
      const { exec } = fakeExec(() =>
        reply('', {
          code: 1,
          stderr:
            "Failed to parse oxlint configuration file.\n  x Both '.oxlintrc.json' and '.oxlintrc.jsonc' found",
        })
      )
      const findings = await runOxlintSetupChecks(root, exec)
      assert.deepEqual(ids(findings), ['oxlint-rule-missing'])
      assert.match(findings[0]!.message, /Failed to parse oxlint configuration/)
    } finally {
      await cleanup(root)
    }
  })

  test('validate.rules overrides severity or turns a finding off', async () => {
    const root = await makeApp({
      installed: false,
      tsgolint: false,
      config: false,
      pikkuConfig: {
        validate: {
          rules: {
            'oxlint-not-installed': 'warn',
            'oxlint-config-missing': 'off',
          },
        },
      },
    })
    try {
      const { exec } = fakeExec(() => reply(resolvedConfig()))
      const findings = await runOxlintSetupChecks(root, exec)
      assert.deepEqual(
        findings.map((f) => [f.id, f.severity]),
        [['oxlint-not-installed', 'warn']]
      )
    } finally {
      await cleanup(root)
    }
  })

  test('oxlint hoisted to a workspace root is found from a member', async () => {
    const root = await mkdtemp(join(tmpdir(), 'pikku-oxlint-ws-'))
    try {
      await write(
        root,
        'package.json',
        JSON.stringify({
          workspaces: ['apps/*'],
          devDependencies: { oxlint: '*', 'oxlint-tsgolint': '*' },
        })
      )
      await write(root, 'node_modules/.bin/oxlint', '')
      await write(root, 'node_modules/oxlint-tsgolint/package.json', '{}')
      await write(root, '.oxlintrc.json', '{}')
      await write(root, 'apps/site/package.json', '{"name":"site"}')
      await write(root, 'apps/site/pikku.config.json', JSON.stringify({}))
      const { exec, calls } = fakeExec(() => reply(resolvedConfig()))
      assert.deepEqual(
        await runOxlintSetupChecks(join(root, 'apps/site'), exec),
        []
      )
      // The config lives at the workspace root, so that is where oxlint runs.
      assert.equal(calls[0]!.cwd, root)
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

describe('oxlint run', () => {
  test('is skipped with a note when oxlint is not installed', async () => {
    const root = await makeApp({ installed: false, tsgolint: false })
    try {
      const { exec, calls } = fakeExec(() => reply({ diagnostics: [] }))
      const findings = await runOxlintRun(root, exec)
      assert.deepEqual(ids(findings), ['oxlint-run-skipped'])
      assert.equal(findings[0]!.severity, 'info')
      assert.match(
        findings[0]!.message,
        /oxlint and oxlint-tsgolint not installed/
      )
      assert.equal(calls.length, 0)
    } finally {
      await cleanup(root)
    }
  })

  test('a clean run reports nothing', async () => {
    const root = await makeApp()
    try {
      const { exec } = fakeExec(() =>
        reply({ diagnostics: [], number_of_files: 3 })
      )
      assert.deepEqual(await runOxlintRun(root, exec), [])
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
      const findings = await runOxlintRun(root, exec)
      assert.deepEqual(
        findings.map((f) => [f.id, f.severity]),
        [
          ['oxlint-typescript-no-misused-promises', 'error'],
          ['oxlint-typescript-no-floating-promises', 'error'],
          ['oxlint-eslint-no-unused-vars', 'warn'],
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
      const findings = await runOxlintRun(root, exec)
      assert.deepEqual(
        findings.map((f) => [f.id, f.severity]),
        [
          ['oxlint-eslint-no-empty', 'error'],
          ['oxlint-eslint-no-debugger', 'error'],
          ['oxlint-eslint-no-unused-vars', 'warn'],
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
              'Unexpected `oxlint-disable` comment that does not specify any rules to disable.'
            ),
          ],
        })
      )
      const findings = await runOxlintRun(root, exec)
      assert.deepEqual(
        findings.map((f) => f.id),
        [
          'oxlint-typescript-ban-ts-comment',
          'oxlint-typescript-no-explicit-any',
          'oxlint-unicorn-no-abusive-eslint-disable',
          'oxlint-eslint-no-debugger',
        ]
      )
      assert.match(findings[0]!.fixHint, /@ts-expect-error -- reason/)
      assert.match(findings[1]!.fixHint, /`unknown` narrowed/)
      assert.match(
        findings[2]!.fixHint,
        /oxlint-disable-next-line <rule> -- reason/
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
      await runOxlintRun(root, exec)
      const call = calls[0]!
      assert.equal(call.file, join(root, 'node_modules/.bin/oxlint'))
      assert.equal(call.cwd, root)
      assert.ok(call.args.includes('--type-aware'))
      assert.deepEqual(call.args.slice(1, 3), ['--format', 'json'])
      assert.ok(
        !call.args.some((a) => a.startsWith('--fix')),
        'oxlint is never run with a --fix flag'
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

  test('oxlintRunArgs never contains a --fix flag, whatever the project', () => {
    const args = oxlintRunArgs(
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
      const findings = await runOxlintRun(root, exec)
      assert.equal(findings.length, OXLINT_MAX_FINDINGS + 1)
      assert.equal(
        findings.slice(0, 30).every((f) => f.severity === 'error'),
        true
      )
      const summary = findings.at(-1)!
      assert.equal(summary.id, 'oxlint-more-findings')
      assert.match(summary.message, /^20 more oxlint findings not shown/)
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
          stderr: 'oxlint-tsgolint: no tsconfig found\nmore',
        })
      )
      const findings = await runOxlintRun(root, exec)
      assert.deepEqual(ids(findings), ['oxlint-run-failed'])
      assert.equal(findings[0]!.severity, 'error')
      assert.match(findings[0]!.message, /exit 2.*no tsconfig found/)
    } finally {
      await cleanup(root)
    }
  })

  test('a timeout is reported and the configured timeout is used', async () => {
    const root = await makeApp({
      pikkuConfig: { validate: { oxlint: { timeoutSeconds: 7 } } },
    })
    try {
      const { exec, calls } = fakeExec(() =>
        reply('', { code: null, timedOut: true })
      )
      const findings = await runOxlintRun(root, exec)
      assert.equal(calls[0]!.timeoutMs, 7000)
      assert.deepEqual(ids(findings), ['oxlint-run-failed'])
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
      await runOxlintRun(root, exec)
      assert.equal(calls[0]!.timeoutMs, 300_000)
    } finally {
      await cleanup(root)
    }
  })

  test("validate.rules['oxlint-run'] = 'off' skips the run", async () => {
    const root = await makeApp({
      pikkuConfig: { validate: { rules: { 'oxlint-run': 'off' } } },
    })
    try {
      const { exec, calls } = fakeExec(() => reply({ diagnostics: [] }))
      assert.deepEqual(await runOxlintRun(root, exec), [])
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
            'oxlint-eslint-no-unused-vars': 'off',
            'oxlint-typescript-no-misused-promises': 'warn',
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
      const findings = await runOxlintRun(root, exec)
      assert.deepEqual(
        findings.map((f) => [f.id, f.severity]),
        [['oxlint-typescript-no-misused-promises', 'warn']]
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
      const findings = await runOxlintRun(root, exec)
      assert.deepEqual(ids(findings), ['oxlint-no-files-linted'])
      assert.equal(findings[0]!.severity, 'warn')
    } finally {
      await cleanup(root)
    }
  })

  test('a monorepo lints from the config directory with absolute source paths', async () => {
    const root = await mkdtemp(join(tmpdir(), 'pikku-oxlint-ws-'))
    try {
      await write(
        root,
        'package.json',
        JSON.stringify({
          workspaces: ['apps/*'],
          devDependencies: { oxlint: '*', 'oxlint-tsgolint': '*' },
        })
      )
      await write(root, 'node_modules/.bin/oxlint', '')
      await write(root, 'node_modules/oxlint-tsgolint/package.json', '{}')
      await write(root, '.oxlintrc.json', '{}')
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
      const findings = await runOxlintRun(join(root, 'apps/site'), exec)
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
  Object.entries(OXLINT_STRICT_RULES)
    .filter(([, level]) => level !== 'off')
    .map(([rule, level]) => [rule, level === 'error' ? 'deny' : 'warn'])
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
      assert.deepEqual(await runOxlintSetupChecks(root, exec), [])
    } finally {
      await cleanup(root)
    }
  })

  test('a config holding the preset, with its overrides, is clean', async () => {
    const root = await strictApp()
    try {
      const { exec } = fakeExec(() => reply(strictResolved()))
      assert.deepEqual(await runOxlintSetupChecks(root, exec), [])
    } finally {
      await cleanup(root)
    }
  })

  test('a missing error rule, a warn rule turned off and a missing plugin are reported', async () => {
    const root = await strictApp()
    try {
      const resolved = strictResolved()
      delete (resolved.rules as Record<string, unknown>)['eqeqeq']
      ;(resolved.rules as Record<string, unknown>)['no-console'] = 'allow'
      ;(resolved.rules as Record<string, unknown>)[
        'typescript/await-thenable'
      ] = 'warn'
      const { exec } = fakeExec(() =>
        reply({ ...resolved, plugins: ['typescript', 'unicorn'] })
      )
      const findings = await runOxlintSetupChecks(root, exec)
      const f = findings.find((x) => x.id === 'oxlint-strict')!
      assert.equal(f.severity, 'error')
      assert.match(f.message, /eqeqeq: not enabled/)
      assert.match(f.message, /no-console: set to "allow"/)
      assert.match(
        f.message,
        /await-thenable: set to "warn", it must be at least "error"/
      )
      assert.match(
        f.message,
        /import\/no-cycle: the "import" plugin is not in "plugins"/
      )
      assert.match(f.fixHint, /pikku enable oxlint --strict/)
    } finally {
      await cleanup(root)
    }
  })

  test('a warn-level rule at error satisfies the preset', async () => {
    const root = await strictApp()
    try {
      const resolved = strictResolved()
      ;(resolved.rules as Record<string, unknown>)['no-console'] = 'deny'
      const { exec } = fakeExec(() => reply(resolved))
      assert.deepEqual(await runOxlintSetupChecks(root, exec), [])
    } finally {
      await cleanup(root)
    }
  })

  test('the test-file override of no-floating-promises is accepted only when strict', async () => {
    const withOverride = {
      overrides: [
        {
          files: OXLINT_STRICT_TEST_FILES,
          rules: { 'typescript/no-floating-promises': 'allow' },
        },
      ],
    }
    const strict = await strictApp()
    const plain = await makeApp()
    try {
      const a = await runOxlintSetupChecks(
        strict,
        fakeExec(() => reply(strictResolved(withOverride))).exec
      )
      assert.deepEqual(a, [])
      const b = await runOxlintSetupChecks(
        plain,
        fakeExec(() => reply(resolvedConfig(withOverride))).exec
      )
      assert.ok(ids(b).includes('oxlint-rule-missing'))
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
                rules: { 'typescript/no-floating-promises': 'allow' },
              },
            ],
          })
        )
      )
      assert.ok(
        ids(await runOxlintSetupChecks(root, exec)).includes(
          'oxlint-rule-missing'
        )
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
      const findings = await runOxlintRun(root, exec)
      const f = findings.find((x) => x.id === 'oxlint-eslint-no-await-in-loop')!
      assert.equal(f.severity, 'warn')
      assert.match(f.fixHint, /mapConcurrent/)
      assert.match(
        f.fixHint,
        /oxlint-disable-next-line no-await-in-loop -- reason/
      )
    } finally {
      await cleanup(root)
    }
  })
})

/**
 * The real thing, with both linters. `bun lint` needs nothing installed. The
 * app's own oxlint needs a node_modules holding oxlint and oxlint-tsgolint:
 * this repo's, or the directory PIKKU_TEST_OXLINT_DIR names.
 */
const findRealInstall = (): string | undefined => {
  const candidates = [
    process.env.PIKKU_TEST_OXLINT_DIR,
    resolve(import.meta.dirname, '../../../../..'),
  ]
  return candidates.find(
    (dir): dir is string =>
      !!dir &&
      existsSync(join(dir, 'node_modules/.bin/oxlint')) &&
      existsSync(join(dir, 'node_modules/oxlint-tsgolint/package.json'))
  )
}
const realInstall = findRealInstall()

const againstTheRealLinter = (linter: Linter | null) => () => {
  const runOxlintSetupChecks = (root: string) =>
    setupChecks(root, undefined, false, linter)
  const runOxlintRun = (root: string) => lintRun(root, undefined, linter)

  const buildApp = async () => {
    const root = await mkdtemp(join(tmpdir(), 'pikku-oxlint-real-'))
    if (linter) await linkCli(root)
    if (!linter) {
      await symlink(
        join(realInstall!, 'node_modules'),
        join(root, 'node_modules')
      )
    }
    await write(
      root,
      'package.json',
      JSON.stringify({
        name: 'app',
        devDependencies: linter ? {} : { oxlint: '*', 'oxlint-tsgolint': '*' },
      })
    )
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
    await write(root, '.oxlintrc.json', JSON.stringify(newOxlintConfig()))
    await write(
      root,
      'src/webhook.ts',
      [
        'declare function verify(sig: string): Promise<boolean>',
        'export async function handle(sig: string) {',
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
      assert.deepEqual(await runOxlintSetupChecks(root), [])
      const findings = await runOxlintRun(root)
      assert.deepEqual(findings.map((f) => f.id).sort(), [
        'oxlint-typescript-no-floating-promises',
        'oxlint-typescript-no-misused-promises',
      ])
      const misused = findings.find(
        (f) => f.id === 'oxlint-typescript-no-misused-promises'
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
      await write(root, 'src/blanket.ts', '/* oxlint-disable */\nexport {}\n')
      await write(root, 'src/scaffold/y.gen.ts', silenced)
      assert.deepEqual(await runOxlintSetupChecks(root), [])
      const findings = (await runOxlintRun(root)).filter((f) =>
        /ban-ts-comment|no-explicit-any|no-abusive/.test(f.id)
      )
      assert.deepEqual(
        findings.map((f) => `${f.id} ${f.message.split(' ')[0]}`).sort(),
        [
          'oxlint-typescript-ban-ts-comment src/silenced.test.ts:1:3',
          'oxlint-typescript-ban-ts-comment src/silenced.ts:1:3',
          'oxlint-typescript-no-explicit-any src/silenced.test.ts:3:26',
          'oxlint-typescript-no-explicit-any src/silenced.ts:3:26',
          'oxlint-unicorn-no-abusive-eslint-disable src/blanket.ts:1:3',
        ]
      )
    } finally {
      await cleanup(root)
    }
  })

  test('a plugins list without unicorn fails setup naming the plugin', async () => {
    const root = await buildApp()
    try {
      await write(
        root,
        '.oxlintrc.json',
        JSON.stringify({ ...newOxlintConfig(), plugins: ['typescript'] })
      )
      const findings = await runOxlintSetupChecks(root)
      assert.deepEqual(ids(findings), ['oxlint-rule-missing'])
      assert.match(
        findings[0]!.message,
        /unicorn\/no-abusive-eslint-disable: the "unicorn" plugin is not in "plugins"/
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
      assert.deepEqual(await runOxlintSetupChecks(root), [])
      const findings = (await runOxlintRun(root)).filter((f) =>
        f.path.includes('reads')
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
      await write(root, '.oxlintrc.json', '{}')
      const findings = await runOxlintSetupChecks(root)
      assert.ok(findings.some((f) => f.id === 'oxlint-rule-missing'))
      assert.ok(findings.some((f) => f.id === 'oxlint-type-aware-off'))
    } finally {
      await cleanup(root)
    }
  })

  test('the strict preset: loops warn outside workflows, test files may float promises', async () => {
    const root = await buildApp()
    try {
      await write(
        root,
        '.oxlintrc.json',
        JSON.stringify(newOxlintConfig(undefined, true))
      )
      await write(
        root,
        'pikku.config.json',
        JSON.stringify({ lint: { strict: true } })
      )
      const loop = [
        'declare function f(n: number): Promise<number>',
        'export async function g(xs: number[]) {',
        '  for (const x of xs) await f(x)',
        '}',
        '',
      ].join('\n')
      const floating =
        'declare function f(): Promise<number>\nexport function t() { f() }\n'
      await write(root, 'src/webhook.ts', 'export {}\n')
      await write(root, 'src/loop.ts', loop)
      await write(root, 'src/loop.workflow.ts', loop)
      await write(root, 'src/float.assert.ts', floating)
      await write(root, 'src/float.ts', floating)
      assert.deepEqual(await runOxlintSetupChecks(root), [])
      const findings = (await runOxlintRun(root)).map(
        (f) => `${f.id} ${f.message.split(' ')[0]!.split(':')[0]}`
      )
      assert.deepEqual(findings.sort(), [
        'oxlint-eslint-no-await-in-loop src/loop.ts',
        'oxlint-typescript-no-floating-promises src/float.ts',
      ])
    } finally {
      await cleanup(root)
    }
  })
}

describe(
  "the run against the app's own oxlint",
  { skip: !realInstall },
  againstTheRealLinter(null)
)
describe('the run against bun lint', againstTheRealLinter(bunLinter()!))

describe('bun lint', () => {
  const linter = bunLinter('1.5.0')!

  test('is used from Bun 1.5, never on Node or an older Bun', () => {
    assert.equal(bunLinter('1.4.9'), undefined)
    assert.equal(bunLinter('1.5.0-canary.3')?.file, process.execPath)
    assert.equal(bunLinter('1.10.0')?.file, process.execPath)
    assert.equal(linter.args[0], 'lint')
  })

  test('an app with no oxlint installed or declared is clean', async () => {
    const root = await makeApp({
      installed: false,
      tsgolint: false,
      declared: [],
    })
    try {
      const { exec, calls } = fakeExec(() => reply(resolvedConfig()))
      assert.deepEqual(await setupChecks(root, exec, false, linter), [])
      assert.equal(calls[0]!.file, process.execPath)
      assert.deepEqual(calls[0]!.args, [...linter.args, '--print-config'])
      const run = fakeExec(() => reply({ diagnostics: [], number_of_files: 1 }))
      assert.deepEqual(await lintRun(root, run.exec, linter), [])
      assert.deepEqual(run.calls[0]!.args.slice(0, 4), [
        ...linter.args,
        '--type-aware',
      ])
    } finally {
      await cleanup(root)
    }
  })

  test('a lint script that passes --type-aware counts, however the linter is started', () => {
    assert.match('bun lint --type-aware', LINT_COMMAND)
    assert.match('oxlint --type-aware', LINT_COMMAND)
    assert.doesNotMatch('eslint --type-aware', LINT_COMMAND)
  })

  test("the app's own lint script is never run in its place", async () => {
    const root = await makeApp({
      installed: false,
      tsgolint: false,
      declared: [],
      scripts: { lint: 'touch HIJACKED' },
    })
    try {
      await write(root, '.oxlintrc.json', JSON.stringify(newOxlintConfig()))
      assert.deepEqual(await setupChecks(root), [])
      assert.deepEqual(await lintRun(root), [])
      assert.equal(existsSync(join(root, 'HIJACKED')), false)
    } finally {
      await cleanup(root)
    }
  })

  for (const [name, files] of Object.entries({
    'inherited through extends': {
      'base.json': JSON.stringify(newOxlintConfig()),
      '.oxlintrc.json': JSON.stringify({
        extends: ['./base.json'],
        ...newOxlintConfig(),
        jsPlugins: undefined,
      }),
    },
    'in oxlint.config.ts': {
      'oxlint.config.ts': `export default ${JSON.stringify(newOxlintConfig())}`,
    },
  })) {
    test(`the plugin rule ${name} counts as on`, async () => {
      const root = await makeApp({
        installed: false,
        tsgolint: false,
        declared: [],
        config: false,
      })
      try {
        for (const [file, text] of Object.entries(files)) {
          await write(root, file, text)
        }
        assert.deepEqual(await setupChecks(root), [])
      } finally {
        await cleanup(root)
      }
    })
  }

  test('a required rule switched off in bunfig.toml is refused', async () => {
    const root = await makeApp({
      installed: false,
      tsgolint: false,
      declared: [],
    })
    try {
      await write(root, '.oxlintrc.json', JSON.stringify(newOxlintConfig()))
      await write(root, 'bunfig.toml', '[lint.rules]\nno-empty = "off"\n')
      const findings = await setupChecks(root)
      assert.deepEqual(ids(findings), ['oxlint-rule-missing'])
      assert.match(findings[0]!.message, /no-empty/)
    } finally {
      await cleanup(root)
    }
  })
})
