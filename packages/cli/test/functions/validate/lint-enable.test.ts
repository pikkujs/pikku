import assert from 'node:assert/strict'
import {
  mkdir,
  mkdtemp,
  symlink,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { describe, test } from 'node:test'
import { parse as parseToml, stringify as stringifyToml } from 'smol-toml'
import {
  fixLintScript,
  installArgs,
  lineDiff,
  mergeLintConfig as mergeToml,
  newLintConfig,
  renderEnableLint,
  runEnableLint,
  type InstallFn,
} from '../../../src/functions/validate/lint-enable.js'
import {
  LINT_STRICT_RULES,
  strictOverrides,
  type LintExec,
} from '../../../src/functions/validate/lint-checks.js'

/** `mergeLintConfig` over a `[lint]` section written as JSON. */
const mergeLintConfig = (
  text: string,
  ...rest: [Parameters<typeof mergeToml>[1]?, boolean?]
): ReturnType<typeof mergeToml> => {
  const merged = mergeToml(stringifyToml({ lint: JSON.parse(text) }), ...rest)
  if (merged.kind !== 'merged') return merged
  return {
    ...merged,
    text: merged.changed
      ? JSON.stringify((parseToml(merged.text) as any).lint)
      : text,
  }
}

const CLI_DIR = fileURLToPath(new URL('../../..', import.meta.url))

const write = async (root: string, rel: string, contents: string) => {
  const path = join(root, rel)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, contents, 'utf8')
}

const makeApp = async (
  opts: {
    lockfile?: string
    scripts?: Record<string, string>
    devDependencies?: Record<string, string>
    config?: [string, string]
  } = {}
) => {
  const root = await mkdtemp(join(tmpdir(), 'pikku-enable-lint-'))
  await write(root, 'pikku.config.json', JSON.stringify({}))
  await write(
    root,
    'package.json',
    JSON.stringify({
      name: 'app',
      scripts: opts.scripts ?? {},
      devDependencies: { '@pikku/cli': '*', ...opts.devDependencies },
    })
  )
  if (opts.lockfile !== '') await write(root, opts.lockfile ?? 'bun.lock', '')
  await mkdir(join(root, 'node_modules/@pikku'), { recursive: true })
  await symlink(CLI_DIR, join(root, 'node_modules/@pikku/cli'))
  await write(root, 'src/index.ts', 'export {}\n')
  if (opts.config) await write(root, opts.config[0], opts.config[1])
  return root
}

/** Pretend the install ran: what a real package manager leaves behind. */
const fakeInstall = (
  _root: string
): { install: InstallFn; calls: Array<{ cmd: string; args: string[] }> } => {
  const calls: Array<{ cmd: string; args: string[] }> = []
  return {
    calls,
    install: async (cmd, args) => {
      calls.push({ cmd, args })
      return 0
    },
  }
}

/** `--print-config` answered from bunfig.toml; a run finds nothing. */
const execFromFile =
  (root: string): LintExec =>
  async (_f, args) => ({
    code: 0,
    timedOut: false,
    stderr: '',
    stdout: args.includes('--print-config')
      ? JSON.stringify({
          rules: (await lintSection(root)).rules,
        })
      : JSON.stringify([]),
  })

const lintSection = async (root: string) =>
  (parseToml(await readFile(join(root, 'bunfig.toml'), 'utf8')) as any).lint

const cleanup = (root: string) => rm(root, { recursive: true, force: true })
const json = async (root: string, rel: string) =>
  JSON.parse(await readFile(join(root, rel), 'utf8'))

const NO_POLICIES = {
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
} as const

describe('mergeLintConfig', () => {
  test('keeps the user rules, plugins and overrides', () => {
    const before = JSON.stringify({
      rules: { 'no-console': 'warn', 'typescript/no-misused-promises': 'warn' },
      overrides: [{ files: ['*.test.ts'], rules: { 'no-console': 'off' } }],
      ignorePatterns: ['dist'],
    })
    const merged = mergeLintConfig(before, NO_POLICIES)
    assert.equal(merged.kind, 'merged')
    if (merged.kind !== 'merged') return
    const out = JSON.parse(merged.text)
    assert.equal(out.rules['no-console'], 'warn')
    assert.equal(out.rules['typescript/no-misused-promises'], 'error')
    assert.equal(out.rules['typescript/no-floating-promises'], 'error')
    assert.equal(out.typeAware, true)
    assert.deepEqual(out.overrides, [
      { files: ['*.test.ts'], rules: { 'no-console': 'off' } },
    ])
    assert.deepEqual(out.ignorePatterns, ['dist'])
  })

  test('adds the policy rules and an exemption for tests and bootstrap files', () => {
    const merged = mergeLintConfig('{}')
    assert.equal(merged.kind, 'merged')
    if (merged.kind !== 'merged') return
    const out = JSON.parse(merged.text)
    assert.equal('node/no-process-env' in out.rules, false)
    assert.equal(out.rules['typescript/no-require-imports'], 'error')
    assert.deepEqual(
      out.rules['no-restricted-imports'][1].paths.map(
        (p: { name: string }) => p.name
      ),
      [
        'fs',
        'node:fs',
        'fs/promises',
        'node:fs/promises',
        'fs-extra',
        'graceful-fs',
        'child_process',
        'node:child_process',
        'execa',
        'cross-spawn',
        'shelljs',
        'commander',
        'yargs',
        'minimist',
        'node:util',
        'util',
      ]
    )
    assert.deepEqual(
      out.rules['no-restricted-properties']
        .slice(1)
        .map(
          (p: { object: string; property: string }) =>
            `${p.object}.${p.property}`
        ),
      [
        'process.env',
        'globalThis.process',
        'global.process',
        'self.process',
        'Bun.spawn',
        'Bun.spawnSync',
        'Bun.$',
        'globalThis.Bun',
        'global.Bun',
        'self.Bun',
        'process.argv',
        'Bun.argv',
        'Deno.args',
        'globalThis.Deno',
        'global.Deno',
        'self.Deno',
      ]
    )
    assert.deepEqual(out.plugins, ['@pikku/cli/lint'])
    assert.equal(out.rules['pikku/prefer-execute-take-first-or-throw'], 'error')
    assert.deepEqual(out.overrides, [
      {
        files: [
          '**/start.ts',
          '**/server.ts',
          '**/bin/**',
          '**/scripts/**',
          '**/artifacts/**',
          '**/*.test.ts',
          '**/*.test.tsx',
          '**/*.spec.ts',
          '**/*.spec.tsx',
        ],
        rules: {
          'no-restricted-imports': 'off',
          'typescript/no-require-imports': 'off',
          'no-restricted-properties': 'off',
          'pikku/prefer-execute-take-first-or-throw': 'off',
          'pikku/no-plain-error': 'off',
          'pikku/no-forbidden-in-function': 'off',
          'pikku/no-session-guard': 'off',
          'pikku/no-card-only-function': 'off',
          'pikku/export-const-arrow': 'off',
          'pikku/function-spacing': 'off',
          'pikku/no-raw-control': 'off',
          'pikku/no-idle-own-part': 'off',
          'pikku/no-own-look': 'off',
        },
      },
      {
        files: ['**/components/ui/**', '**/*.stories.tsx'],
        rules: {
          'pikku/no-raw-control': 'off',
          'pikku/no-idle-own-part': 'off',
          'pikku/no-own-look': 'off',
        },
      },
    ])
    assert.equal(out.rules['pikku/no-raw-control'], 'error')
    assert.equal(out.rules['pikku/no-own-look'], 'warn')
    const again = mergeLintConfig(merged.text)
    assert.equal(again.kind === 'merged' && again.changed, false)
  })

  test('a key set to off adds none of its rules and no exemption for them', () => {
    const merged = mergeLintConfig('{}', {
      ...NO_POLICIES,
      enforceCliCommands: 'error',
    })
    assert.equal(merged.kind, 'merged')
    if (merged.kind !== 'merged') return
    const out = JSON.parse(merged.text)
    assert.deepEqual(
      out.rules['no-restricted-imports'][1].paths.map(
        (p: { name: string }) => p.name
      ),
      ['commander', 'yargs', 'minimist', 'node:util', 'util']
    )
    assert.equal('typescript/no-require-imports' in out.rules, false)
    assert.deepEqual(out.overrides[0].rules, {
      'no-restricted-imports': 'off',
      'no-restricted-properties': 'off',
    })
  })

  test('a warning rule switched off as allow is raised like one set to off', () => {
    const merged = mergeLintConfig(
      JSON.stringify({ rules: { 'pikku/no-own-look': 'allow' } })
    )
    assert.equal(merged.kind, 'merged')
    if (merged.kind !== 'merged') return
    assert.equal(JSON.parse(merged.text).rules['pikku/no-own-look'], 'warn')
  })

  test('a rule added later joins the component library exemption already there', () => {
    const before = newLintConfig() as {
      rules: Record<string, unknown>
      overrides: Array<{ rules: Record<string, unknown> }>
    }
    delete before.rules['pikku/no-own-look']
    for (const o of before.overrides) delete o.rules['pikku/no-own-look']
    const merged = mergeLintConfig(JSON.stringify(before))
    assert.equal(merged.kind, 'merged')
    if (merged.kind !== 'merged') return
    assert.deepEqual(
      JSON.parse(merged.text).overrides.map(
        (o: { rules: Record<string, unknown> }) => o.rules['pikku/no-own-look']
      ),
      ['off', 'off']
    )
  })

  test('upgrading keeps a customised exemption and adds only the new rule to it', () => {
    const before = newLintConfig() as {
      rules: Record<string, unknown>
      overrides: Array<{ rules: Record<string, unknown> }>
    }
    delete before.rules['pikku/prefer-execute-take-first-or-throw']
    delete before.overrides[0]!.rules[
      'pikku/prefer-execute-take-first-or-throw'
    ]
    before.overrides[0]!.rules['no-restricted-properties'] = 'error'
    const merged = mergeLintConfig(JSON.stringify(before))
    assert.equal(merged.kind, 'merged')
    if (merged.kind !== 'merged') return
    const out = JSON.parse(merged.text)
    assert.equal(out.overrides.length, 2)
    assert.equal(out.overrides[0].rules['no-restricted-properties'], 'error')
    assert.equal(
      out.overrides[0].rules['pikku/prefer-execute-take-first-or-throw'],
      'off'
    )
  })

  test('a user node:util path restricted for other names gets parseArgs added as its own entry', () => {
    const merged = mergeLintConfig(
      JSON.stringify({
        rules: {
          'no-restricted-imports': [
            'error',
            { paths: [{ name: 'node:util', importNames: ['promisify'] }] },
          ],
        },
      }),
      { ...NO_POLICIES, enforceCliCommands: 'error' }
    )
    assert.equal(merged.kind, 'merged')
    if (merged.kind !== 'merged') return
    const paths = JSON.parse(merged.text).rules['no-restricted-imports'][1]
      .paths as Array<{ name: string; importNames?: string[] }>
    assert.deepEqual(
      paths.filter((p) => p.name === 'node:util').map((p) => p.importNames),
      [['promisify'], ['parseArgs']]
    )
  })

  test('fills in the fs modules an existing no-restricted-imports leaves out', () => {
    const merged = mergeLintConfig(
      JSON.stringify({
        rules: {
          'no-restricted-imports': [
            'error',
            { paths: ['lodash', { name: 'fs', message: 'mine' }] },
          ],
        },
      }),
      { ...NO_POLICIES, enforceContentService: 'error' }
    )
    assert.equal(merged.kind, 'merged')
    if (merged.kind !== 'merged') return
    const paths = JSON.parse(merged.text).rules['no-restricted-imports'][1]
      .paths as Array<string | { name: string; message?: string }>
    assert.deepEqual(
      paths.map((p) => (typeof p === 'string' ? p : p.name)),
      [
        'lodash',
        'fs',
        'node:fs',
        'fs/promises',
        'node:fs/promises',
        'fs-extra',
        'graceful-fs',
      ]
    )
    assert.equal((paths[1] as { message: string }).message, 'mine')
  })

  test('keeps rule options but raises the level and drops checksConditionals:false', () => {
    const merged = mergeLintConfig(
      JSON.stringify({
        rules: {
          'typescript/no-misused-promises': [
            'warn',
            { checksConditionals: false, checksVoidReturn: false },
          ],
        },
      })
    )
    assert.equal(merged.kind, 'merged')
    if (merged.kind !== 'merged') return
    assert.deepEqual(
      JSON.parse(merged.text).rules['typescript/no-misused-promises'],
      ['error', { checksVoidReturn: false }]
    )
  })

  test('raises no-empty to error and drops allowEmptyCatch:true', () => {
    const merged = mergeLintConfig(
      JSON.stringify({
        rules: { 'no-empty': ['warn', { allowEmptyCatch: true }] },
      })
    )
    assert.equal(merged.kind, 'merged')
    if (merged.kind !== 'merged') return
    assert.deepEqual(JSON.parse(merged.text).rules['no-empty'], ['error', {}])
  })

  test('drops the options that let @ts-ignore, @ts-nocheck, a bare @ts-expect-error or any rest args through', () => {
    const merged = mergeLintConfig(
      JSON.stringify({
        rules: {
          'typescript/ban-ts-comment': [
            'error',
            {
              'ts-ignore': 'allow-with-description',
              'ts-nocheck': false,
              'ts-expect-error': false,
              minimumDescriptionLength: 10,
            },
          ],
          'typescript/no-explicit-any': [
            'warn',
            { ignoreRestArgs: true, fixToUnknown: true },
          ],
        },
      })
    )
    assert.equal(merged.kind, 'merged')
    if (merged.kind !== 'merged') return
    const { rules } = JSON.parse(merged.text)
    assert.deepEqual(rules['typescript/ban-ts-comment'], [
      'error',
      { minimumDescriptionLength: 10 },
    ])
    assert.deepEqual(rules['typescript/no-explicit-any'], [
      'error',
      { fixToUnknown: true },
    ])
  })

  test('a ban-ts-comment option stricter than the default is kept', () => {
    const text = mergeLintConfig(
      JSON.stringify({
        rules: {
          'typescript/ban-ts-comment': ['error', { 'ts-expect-error': true }],
        },
      })
    )
    assert.equal(text.kind, 'merged')
    if (text.kind !== 'merged') return
    assert.deepEqual(JSON.parse(text.text).rules['typescript/ban-ts-comment'], [
      'error',
      { 'ts-expect-error': true },
    ])
  })

  test('an override that lets tests use any is reported, not rewritten', () => {
    const merged = mergeLintConfig(
      JSON.stringify({
        overrides: [
          {
            files: ['**/*.test.ts'],
            rules: {
              'typescript/no-explicit-any': 'off',
              'typescript/ban-ts-comment': ['error', { 'ts-ignore': false }],
            },
          },
        ],
      })
    )
    assert.equal(merged.kind, 'merged')
    if (merged.kind !== 'merged') return
    assert.equal(merged.warnings.length, 2)
    assert.match(merged.warnings[0]!, /lowers typescript\/ban-ts-comment/)
    assert.match(merged.warnings[1]!, /lowers typescript\/no-explicit-any/)
  })

  test('a second run changes nothing, byte for byte', () => {
    const first = mergeLintConfig('{"rules":{"no-console":"warn"}}')
    assert.equal(first.kind, 'merged')
    if (first.kind !== 'merged') return
    assert.equal(first.changed, true)
    const second = mergeLintConfig(first.text)
    assert.equal(second.kind, 'merged')
    if (second.kind !== 'merged') return
    assert.equal(second.changed, false)
    assert.equal(second.text, first.text)
  })

  test('an override that lowers a rule is reported, not rewritten', () => {
    const merged = mergeLintConfig(
      JSON.stringify({
        overrides: [
          {
            files: ['src/legacy/**'],
            rules: { 'typescript/no-floating-promises': 'off' },
          },
        ],
      })
    )
    assert.equal(merged.kind, 'merged')
    if (merged.kind !== 'merged') return
    assert.match(merged.warnings[0]!, /no-floating-promises/)
    assert.equal(
      JSON.parse(merged.text).overrides[0].rules[
        'typescript/no-floating-promises'
      ],
      'off'
    )
  })
})

describe('bunfig.toml', () => {
  test('a new [lint] section is appended, keeping what the file holds', () => {
    const before = '# mine\n[install]\nexact = true\n'
    const merged = mergeToml(before)
    assert.equal(merged.kind, 'merged')
    if (merged.kind !== 'merged') return
    assert.ok(merged.text.startsWith(before))
    assert.deepEqual((parseToml(merged.text) as any).lint.plugins, [
      '@pikku/cli/lint',
    ])
  })

  test('a [lint] section is not rewritten over comments', () => {
    const merged = mergeToml('# mine\n[lint]\n')
    assert.equal(merged.kind, 'unsafe')
  })

  test('text that is not TOML is never rewritten', () => {
    assert.equal(mergeToml('[lint\n').kind, 'unsafe')
  })
})

describe('helpers', () => {
  test('lint script: add, move off oxlint, leave alone', () => {
    assert.equal(fixLintScript(undefined), 'bun lint')
    assert.equal(fixLintScript('oxlint src'), 'bun lint src')
    assert.equal(fixLintScript('oxlint --type-aware src'), 'bun lint src')
    assert.equal(fixLintScript('bun lint src'), undefined)
    assert.equal(fixLintScript('eslint .'), undefined)
  })

  test('install args per package manager', () => {
    const names = ['@pikku/cli@^1']
    assert.deepEqual(installArgs('bun', '/x', names), [
      'add',
      '-d',
      '@pikku/cli@^1',
    ])
    assert.deepEqual(installArgs('yarn', '/x', names), [
      'add',
      '-D',
      '@pikku/cli@^1',
    ])
    assert.deepEqual(installArgs('npm', '/x', names), [
      'install',
      '-D',
      '@pikku/cli@^1',
    ])
    assert.deepEqual(installArgs('pnpm', '/x', []), ['install'])
  })

  test('lineDiff marks added and removed lines', () => {
    assert.equal(lineDiff('a\nb', 'a\nc'), '- b\n+ c')
  })
})

describe('runEnableLint', () => {
  test('--dry-run writes and installs nothing, and shows the plan', async () => {
    const root = await makeApp({ lockfile: 'pnpm-lock.yaml' })
    try {
      const { install, calls } = fakeInstall(root)
      const before = await readFile(join(root, 'package.json'), 'utf8')
      const out = await runEnableLint(root, { dryRun: true, install })
      assert.equal(calls.length, 0)
      assert.equal(out.packageManager, 'pnpm')
      assert.equal(await readFile(join(root, 'package.json'), 'utf8'), before)
      await assert.rejects(readFile(join(root, 'bunfig.toml')))
      assert.ok(out.actions.includes('config: create bunfig.toml'))
      assert.ok(out.diffs.some((d) => d.file === 'bunfig.toml'))
      assert.ok(
        out.diffs
          .find((d) => d.file === 'package.json')!
          .diff.includes('bun lint')
      )
    } finally {
      await cleanup(root)
    }
  })

  test('sets a bare app up with nothing installed, then a second run is a no-op', async (t) => {
    const root = await makeApp()
    try {
      const { install, calls } = fakeInstall(root)
      const first = await runEnableLint(root, { install })
      assert.equal(first.ok, true, JSON.stringify(first))
      assert.equal(first.lintFindings, 0)
      assert.equal(calls.length, 0)
      const pkg = await json(root, 'package.json')
      assert.equal(pkg.scripts.lint, 'bun lint')
      assert.deepEqual(pkg.devDependencies, { '@pikku/cli': '*' })
      const pkgText = await readFile(join(root, 'package.json'), 'utf8')
      const cfgText = await readFile(join(root, 'bunfig.toml'), 'utf8')
      const second = await runEnableLint(root, { install })
      assert.equal(second.ok, true)
      assert.ok(second.actions.includes('bun lint is already enabled'))
      const output = t.mock.method(console, 'log', () => {})
      renderEnableLint(undefined, first)
      assert.match(
        output.mock.calls.at(-1)!.arguments[0],
        /Run bun lint .*pikku validate/
      )
      assert.equal(await readFile(join(root, 'package.json'), 'utf8'), pkgText)
      assert.equal(await readFile(join(root, 'bunfig.toml'), 'utf8'), cfgText)
    } finally {
      await cleanup(root)
    }
  })

  test('merges into an existing section, and moves the script off oxlint', async () => {
    const root = await makeApp({
      config: [
        'bunfig.toml',
        '[lint]\nignorePatterns = ["dist"]\n[lint.rules]\nno-console = "warn"\n',
      ],
      scripts: { lint: 'oxlint src' },
    })
    try {
      const out = await runEnableLint(root, { exec: execFromFile(root) })
      assert.equal(out.ok, true, JSON.stringify(out))
      const config = await lintSection(root)
      assert.equal(config.rules['no-console'], 'warn')
      assert.deepEqual([...config.ignorePatterns], ['dist'])
      assert.equal(
        (await json(root, 'package.json')).scripts.lint,
        'bun lint src'
      )
    } finally {
      await cleanup(root)
    }
  })

  test('an oxlint config is refused: it would override bunfig.toml', async () => {
    const root = await makeApp({ config: ['.oxlintrc.json', '{}'] })
    try {
      const out = await runEnableLint(root, { exec: execFromFile(root) })
      assert.equal(out.ok, false)
      assert.match(out.manual[0]!, /delete \.oxlintrc\.json/)
    } finally {
      await cleanup(root)
    }
  })

  test('an app without @pikku/cli gets it, for the lint plugin', async () => {
    const root = await makeApp()
    try {
      await write(root, 'package.json', JSON.stringify({ name: 'app' }))
      await rm(join(root, 'node_modules/@pikku/cli'))
      const out = await runEnableLint(root, { dryRun: true })
      assert.match(out.actions[0]!, /add @pikku\/cli/)
    } finally {
      await cleanup(root)
    }
  })

  for (const [name, manifest] of [
    ['only a workspace member has @pikku/cli', undefined],
    ['the installed @pikku/cli predates the plugin', { exports: {} }],
  ] as const) {
    test(`${name}: an install that does not help leaves the rule out`, async () => {
      const root = await makeApp()
      try {
        await rm(join(root, 'node_modules/@pikku/cli'))
        if (manifest) {
          await write(
            root,
            'node_modules/@pikku/cli/package.json',
            JSON.stringify(manifest)
          )
        }
        const { install, calls } = fakeInstall(root)
        const out = await runEnableLint(root, {
          install,
          exec: execFromFile(root),
        })
        assert.ok(calls[0]!.args.includes('@pikku/cli'))
        assert.equal(out.ok, false)
        assert.match(out.manual.join('\n'), /does not resolve/)
        const config = await lintSection(root)
        assert.equal(config.plugins, undefined)
        assert.equal(
          config.rules['pikku/prefer-execute-take-first-or-throw'],
          undefined
        )
      } finally {
        await cleanup(root)
      }
    })
  }

  test('a failed install is reported and exits non-zero', async () => {
    const root = await makeApp()
    try {
      await rm(join(root, 'node_modules/@pikku/cli'))
      const out = await runEnableLint(root, {
        install: async () => 1,
        exec: execFromFile(root),
      })
      assert.equal(out.ok, false)
      assert.match(out.manual[0]!, /install failed/)
    } finally {
      await cleanup(root)
    }
  })
})

describe('strict preset', () => {
  test('a new config carries every preset rule and both overrides', () => {
    const c = newLintConfig(undefined, true) as {
      rules: Record<string, string>
      overrides: Array<{ files: string[]; rules: Record<string, string> }>
    }
    for (const [rule, level] of Object.entries(LINT_STRICT_RULES)) {
      assert.equal(c.rules[rule], level, rule)
    }
    assert.equal(c.overrides.length, 2 + strictOverrides().length)
    assert.ok(
      c.overrides.some(
        (o) =>
          o.files.includes('**/*.workflow.ts') &&
          o.rules['no-await-in-loop'] === 'off'
      )
    )
    assert.ok(
      c.overrides.some(
        (o) =>
          o.files.includes('**/*.assert.ts') &&
          o.rules['typescript/no-floating-promises'] === 'off'
      )
    )
  })

  test('merge keeps stricter and user-tuned entries, raises weaker ones, adds the rest', () => {
    const before = JSON.stringify({
      rules: {
        'no-console': 'error',
        'no-await-in-loop': 'off',
        'typescript/no-explicit-any': ['warn', { ignoreRestArgs: true }],
        'no-shadow': 'off',
        'require-await': 'error',
      },
    })
    const merged = mergeLintConfig(before, NO_POLICIES, true)
    assert.equal(merged.kind, 'merged')
    if (merged.kind !== 'merged') return
    const out = JSON.parse(merged.text)
    assert.equal(out.rules['no-console'], 'error')
    assert.equal(out.rules['no-await-in-loop'], 'warn')
    // required at error, so it is raised and the defeating option removed
    assert.deepEqual(out.rules['typescript/no-explicit-any'], ['error', {}])
    assert.equal(out.rules['no-shadow'], 'warn')
    assert.equal(out.rules['eqeqeq'], 'error')
    assert.equal(
      out.rules['require-await'],
      'error',
      'an off entry never replaces the user rule'
    )
    assert.equal(out.rules['import/no-default-export'], 'off')
    assert.equal(out.overrides.length, 2)
  })

  test('a user rule set to allow is treated as off and raised to the preset warn', () => {
    const merged = mergeLintConfig(
      JSON.stringify({ rules: { 'no-shadow': 'allow' } }),
      NO_POLICIES,
      true
    )
    assert.equal(merged.kind, 'merged')
    if (merged.kind !== 'merged') return
    assert.equal(JSON.parse(merged.text).rules['no-shadow'], 'warn')
  })

  test('without the flag the preset is not merged', () => {
    const merged = mergeLintConfig('{}', NO_POLICIES)
    assert.equal(
      merged.kind === 'merged' && !merged.text.includes('no-await-in-loop'),
      true
    )
  })

  test('the test-file override does not draw a warning about a lowered required rule', () => {
    const merged = mergeLintConfig('{}', NO_POLICIES, true)
    assert.equal(merged.kind === 'merged' && merged.warnings.length, 0)
  })

  test('runEnableLint --strict writes the preset and lint.strict, and validate is then clean', async () => {
    const root = await makeApp({ config: ['bunfig.toml', '[lint]\n'] })
    try {
      const { install } = fakeInstall(root)
      const out = await runEnableLint(root, {
        strict: true,
        install,
        exec: execFromFile(root),
      })
      assert.deepEqual(out.remaining, [])
      assert.equal(out.ok, true)
      assert.deepEqual((await json(root, 'pikku.config.json')).lint, {
        strict: true,
      })
      assert.equal((await lintSection(root)).rules['import/no-cycle'], 'error')
    } finally {
      await cleanup(root)
    }
  })

  test('--dry-run --strict shows the pikku.config.json diff and writes nothing', async () => {
    const root = await makeApp({ config: ['bunfig.toml', '[lint]\n'] })
    try {
      const out = await runEnableLint(root, { strict: true, dryRun: true })
      assert.ok(
        out.diffs.some(
          (d) =>
            d.file === 'pikku.config.json' && d.diff.includes('"strict": true')
        )
      )
      assert.equal((await json(root, 'pikku.config.json')).lint, undefined)
    } finally {
      await cleanup(root)
    }
  })
})
