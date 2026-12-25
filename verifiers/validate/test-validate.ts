import './test/schema-inspection.test.js'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import * as assert from 'node:assert'
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runValidate } from '@pikku/cli/validate'
import { newOxlintConfig } from '../../packages/cli/dist/src/functions/validate/oxlint-enable.js'

const root = process.cwd()
const configPath = join(root, 'pikku.config.json')

const coreImports = async (): Promise<string[]> => {
  const { findings } = await runValidate(root)
  return findings
    .filter((finding) => finding.id === 'core-import')
    .map((finding) => `${finding.severity} ${finding.fixHint}`)
}

/**
 * Restores the config whatever the assertions do, so a failure does not leave
 * the verifier's own project with a lint rule switched off.
 */
const withConfig = async (patch: unknown, body: () => Promise<void>) => {
  const original = await readFile(configPath, 'utf8')
  await writeFile(configPath, JSON.stringify(patch, null, 2))
  try {
    await body()
  } finally {
    await writeFile(configPath, original)
  }
}

test('app code reaching past #pikku into @pikku/core is reported', async () => {
  assert.deepStrictEqual(await coreImports(), [
    "error Import the same names from '#pikku/error'",
    "error Nothing in '#pikku' carries these names yet — that is a gap in " +
      'what the CLI emits, so please open an issue naming them. ' +
      "'@pikku/core/services' is the one subpath an app may name, for the " +
      'service implementations it picks in bootstrap. To keep the import ' +
      'meanwhile, set "lint": { "coreImport": "off" } in pikku.config.json',
  ])
})

const workerTimers = async () => {
  const { findings } = await runValidate(root)
  return findings.filter((finding) => finding.id === 'worker-timers')
}

test('setTimeout and setInterval in app code are reported as PKU731', async () => {
  const findings = await workerTimers()
  assert.deepStrictEqual(
    findings.map((finding) => [
      finding.code,
      finding.severity,
      finding.message.match(/uses (.*?) —/)?.[1],
    ]),
    [
      ['PKU731', 'error', "import of 'node:timers/promises'"],
      ['PKU731', 'error', 'setTimeout()'],
      ['PKU731', 'error', 'globalThis.setInterval()'],
    ]
  )
  assert.ok(
    findings.every((finding) => finding.path.includes('delays-in-a-worker.ts'))
  )
  assert.match(findings[0]!.message, /stops after the event that woke it/)
  assert.match(findings[0]!.fixHint, /queue/)
  assert.match(findings[0]!.fixHint, /scheduled task/)
})

test('lint.timers lowers the severity and switches the rule off', async () => {
  await withConfig(
    {
      tsconfig: './tsconfig.json',
      outDir: '.pikku',
      lint: { timers: 'warn' },
    },
    async () => {
      const findings = await workerTimers()
      assert.equal(findings.length, 3)
      assert.ok(findings.every((finding) => finding.severity === 'warn'))
    }
  )
  await withConfig(
    {
      tsconfig: './tsconfig.json',
      outDir: '.pikku',
      lint: { timers: 'off' },
    },
    async () => {
      assert.deepStrictEqual(await workerTimers(), [])
    }
  )
})

test('a better-auth older than Pikku supports is reported', async () => {
  const app = join(root, 'apps', 'old-auth')
  await mkdir(app, { recursive: true })
  try {
    await writeFile(
      join(app, 'package.json'),
      JSON.stringify({ dependencies: { 'better-auth': '^1.7.28' } })
    )
    const { findings } = await runValidate(root)
    assert.deepStrictEqual(
      findings
        .filter((finding) => finding.id === 'better-auth-version-below-min')
        .map((finding) => finding.severity),
      ['error']
    )
  } finally {
    await rm(join(root, 'apps'), { recursive: true, force: true })
  }
})

test('a package that depends on node-postgres is reported', async () => {
  const app = join(root, 'apps', 'node-postgres')
  await mkdir(app, { recursive: true })
  try {
    await writeFile(
      join(app, 'package.json'),
      JSON.stringify({ dependencies: { pg: '^8.0.0' } })
    )
    const { findings } = await runValidate(root)
    assert.deepStrictEqual(
      findings
        .filter((finding) => finding.id === 'postgres-driver-node-postgres')
        .map((finding) => finding.severity),
      ['error']
    )
  } finally {
    await rm(join(root, 'apps'), { recursive: true, force: true })
  }
})

test('pikku validate exits non-zero when it reports an error', () => {
  const run = spawnSync(
    'node',
    [join(root, '../../packages/cli/dist/bin/pikku.js'), 'validate'],
    { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }
  )
  assert.strictEqual(run.status, 1, `${run.stdout}\n${run.stderr}`)
})

test('the service implementations bootstrap picks are not reported', async () => {
  const services = await readFile(join(root, 'src', 'services.ts'), 'utf8')
  assert.ok(services.includes("from '@pikku/core/services'"))

  const { findings } = await runValidate(root)
  assert.deepStrictEqual(
    findings.filter((finding) => finding.path.endsWith('services.ts')),
    []
  )
})

test('pikku all reports a core service the app builds (PKU726)', async () => {
  const servicesPath = join(root, 'src', 'services.ts')
  const original = await readFile(servicesPath, 'utf8')
  const pikkuAll = () =>
    spawnSync(
      'node',
      [join(root, '../../packages/cli/dist/bin/pikku.js'), 'all'],
      {
        cwd: root,
        encoding: 'utf8',
        maxBuffer: 256 * 1024 * 1024,
      }
    )
  const output = (run: ReturnType<typeof pikkuAll>) =>
    `${run.stdout}\n${run.stderr}`
  try {
    assert.ok(
      !output(pikkuAll()).includes('[PKU726]'),
      'a factory that hands on the host services is not reported'
    )
    await writeFile(
      servicesPath,
      original
        .replace(
          'TypedVariablesService }',
          'TypedVariablesService, ConsoleLogger, InMemoryCacheService }'
        )
        .replace(
          '    config,\n',
          '    config,\n    logger: new ConsoleLogger(),\n    cache: new InMemoryCacheService(),\n'
        )
    )
    const run = output(pikkuAll())
    assert.ok(run.includes("returns 'cache'"), run)
    assert.ok(run.includes("returns 'logger'"), run)
  } finally {
    await writeFile(servicesPath, original)
  }
})

test('the lint key lowers the severity', async () => {
  await withConfig(
    {
      tsconfig: './tsconfig.json',
      outDir: '.pikku',
      lint: { coreImport: 'warn' },
    },
    async () => {
      const findings = await coreImports()
      assert.equal(findings.length, 2)
      assert.ok(findings.every((finding) => finding.startsWith('warn ')))
    }
  )
})

const oxlintConfigPath = join(root, '.oxlintrc.json')
const swallowingPath = join(root, 'src', 'functions', 'swallows-a-failure.ts')

/**
 * Written for the test and removed after it: committed, the empty catch would
 * fail the repository's own `bun run lint`, which lints `verifiers/`.
 */
const withEmptyCatch = async (noEmpty: unknown, body: () => Promise<void>) => {
  await writeFile(
    oxlintConfigPath,
    JSON.stringify({
      options: { typeAware: true },
      rules: {
        'typescript/no-misused-promises': 'error',
        'typescript/no-floating-promises': 'error',
        'no-empty': noEmpty,
      },
    })
  )
  await writeFile(
    swallowingPath,
    'export const parse = (raw: string): unknown => {\n' +
      '  try {\n' +
      '    return JSON.parse(raw)\n' +
      '  } catch {}\n' +
      '  return null\n' +
      '}\n'
  )
  try {
    await body()
  } finally {
    await rm(oxlintConfigPath, { force: true })
    await rm(swallowingPath, { force: true })
  }
}

test('an empty catch fails validate through the app oxlint', async () => {
  await withEmptyCatch('error', async () => {
    const { findings } = await runValidate(root)
    assert.deepStrictEqual(
      findings
        .filter((finding) => finding.id === 'oxlint-eslint-no-empty')
        .map((finding) => [finding.severity, finding.path]),
      [['error', swallowingPath]]
    )
  })
})

test('allowEmptyCatch is refused as a way to keep no-empty on', async () => {
  await withEmptyCatch(['error', { allowEmptyCatch: true }], async () => {
    const { findings } = await runValidate(root)
    const missing = findings.filter(
      (finding) => finding.id === 'oxlint-rule-missing'
    )
    assert.equal(missing.length, 1)
    assert.match(missing[0]!.message, /"allowEmptyCatch" is true/)
    assert.deepStrictEqual(
      findings.filter((finding) => finding.id === 'oxlint-eslint-no-empty'),
      []
    )
  })
})

test('the lint key switches the rule off', async () => {
  await withConfig(
    {
      tsconfig: './tsconfig.json',
      outDir: '.pikku',
      lint: { coreImport: 'off' },
    },
    async () => {
      assert.deepStrictEqual(await coreImports(), [])
    }
  )
})

/**
 * A service file that breaks every code-policy key: it starts a process, uses
 * the disk, reads the environment and parses argv. The last two reads carry a
 * plain oxlint comment, the only exemption that exists for a single line.
 */
const POLICY_VIOLATIONS = `import { execFileSync } from 'node:child_process'
import { cp, readFileSync, rename, writeFileSync } from 'node:fs'

export const run = () => {
  execFileSync('ps', ['-ax'])
  const text = readFileSync('/tmp/a', 'utf8')
  writeFileSync('/tmp/b', text)
  cp('/tmp/b', '/tmp/c', () => {})
  rename('/tmp/c', '/tmp/d', () => {})
  const token = process.env.API_TOKEN
  const copy = { ...process.env }
  const [repo, home, mode = 'ci'] = process.argv.slice(2)
  // oxlint-disable-next-line no-restricted-properties -- bootstrap value read before services exist
  const exempt = process.env.EXEMPT
  const viaGlobal = globalThis.process.env.GLOBAL_TOKEN
  const argvViaGlobal = globalThis.process.argv
  const bunArgv = globalThis.Bun.argv
  globalThis.Bun.spawn(['ps'])
  const denoArgs = globalThis.Deno.args
  const globalEnv = global.process.env.GLOBAL_ENV
  const selfArgv = self.process.argv
  global.Bun.spawn(['ps'])
  const selfDeno = self.Deno.args
  // oxlint-disable-next-line no-restricted-properties -- bootstrap value read before services exist
  const globalExempt = globalThis.process.env.GLOBAL_EXEMPT
  return [token, copy, repo, home, mode, exempt, viaGlobal, argvViaGlobal, bunArgv, denoArgs, globalEnv, selfArgv, selfDeno, globalExempt]
}
`

const servicePath = join(root, 'src', 'services', 'addon-service.ts')
const startPath = join(root, 'src', 'start.ts')

/** The `.oxlintrc.json` `pikku enable oxlint` writes, plus the two fixture files. */
const withPolicyApp = async (config: unknown, body: () => Promise<void>) => {
  await mkdir(join(root, 'src', 'services'), { recursive: true })
  await writeFile(oxlintConfigPath, JSON.stringify(config))
  await writeFile(servicePath, POLICY_VIOLATIONS)
  await writeFile(startPath, POLICY_VIOLATIONS)
  try {
    await body()
  } finally {
    await rm(oxlintConfigPath, { force: true })
    await rm(join(root, 'src', 'services'), { recursive: true, force: true })
    await rm(startPath, { force: true })
  }
}

const policyHits = async (file: string): Promise<string[]> => {
  const { findings } = await runValidate(root)
  return findings
    .filter(
      (finding) =>
        finding.path === file &&
        /^oxlint-(eslint-no-restricted|typescript-no-require)/.test(finding.id)
    )
    .map((finding) => {
      const line = /:(\d+):\d+/.exec(finding.message)?.[1]
      return `${finding.id.replace('oxlint-', '')}@${line}`
    })
    .sort()
}

test('a service that spawns, reads the disk, the env and argv, directly or through globalThis, global or self, is reported line by line', async () => {
  await withPolicyApp(newOxlintConfig(), async () => {
    assert.deepStrictEqual(await policyHits(servicePath), [
      'eslint-no-restricted-imports@1',
      'eslint-no-restricted-imports@2',
      'eslint-no-restricted-properties@10',
      'eslint-no-restricted-properties@11',
      'eslint-no-restricted-properties@12',
      'eslint-no-restricted-properties@15',
      'eslint-no-restricted-properties@16',
      'eslint-no-restricted-properties@17',
      'eslint-no-restricted-properties@18',
      'eslint-no-restricted-properties@19',
      'eslint-no-restricted-properties@20',
      'eslint-no-restricted-properties@21',
      'eslint-no-restricted-properties@22',
      'eslint-no-restricted-properties@23',
    ])
  })
})

test('the bootstrap override exempts start.ts, which has the same violations', async () => {
  await withPolicyApp(newOxlintConfig(), async () => {
    assert.deepStrictEqual(await policyHits(startPath), [])
  })
})

test('a config that only has the old node/no-process-env rule is refused for every key, and fs-extra is now required too', async () => {
  const legacy = {
    plugins: ['typescript', 'node'],
    options: { typeAware: true },
    rules: {
      'typescript/no-misused-promises': 'error',
      'typescript/no-floating-promises': 'error',
      'no-empty': 'error',
      'no-restricted-imports': [
        'error',
        {
          paths: ['fs', 'node:fs', 'fs/promises', 'node:fs/promises'].map(
            (name) => ({ name, allowTypeImports: true })
          ),
        },
      ],
      'typescript/no-require-imports': 'error',
      'node/no-process-env': 'error',
    },
  }
  await withPolicyApp(legacy, async () => {
    const { findings } = await runValidate(root)
    assert.deepStrictEqual(
      findings
        .filter((finding) => finding.id.startsWith('oxlint-enforce-'))
        .map((finding) => finding.id)
        .sort(),
      [
        'oxlint-enforce-block-look',
        'oxlint-enforce-blocks',
        'oxlint-enforce-cli-commands',
        'oxlint-enforce-content-service',
        'oxlint-enforce-no-session-guard',
        'oxlint-enforce-permission-gate',
        'oxlint-enforce-supervisor',
        'oxlint-enforce-throwing-queries',
        'oxlint-enforce-typed-errors',
        'oxlint-enforce-variables-service',
      ]
    )
  })
})

test('turning a key off stops requiring and reporting its rules', async () => {
  await withConfig(
    {
      tsconfig: './tsconfig.json',
      outDir: '.pikku',
      lint: {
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
      },
    },
    async () => {
      await withPolicyApp(
        { options: { typeAware: true }, rules: {} },
        async () => {
          const { findings } = await runValidate(root)
          assert.deepStrictEqual(
            findings.filter((finding) =>
              finding.id.startsWith('oxlint-enforce-')
            ),
            []
          )
        }
      )
    }
  )
})

const LOOP = [
  'declare function send(n: number): Promise<void>',
  'export const run = async (xs: number[]) => {',
  '  for (const x of xs) await send(x)',
  '}',
  '',
].join('\n')
const loopPath = join(root, 'src', 'services', 'fanout.ts')
const workflowLoopPath = join(root, 'src', 'services', 'fanout.workflow.ts')

const withStrictApp = async (oxlint: unknown, body: () => Promise<void>) => {
  await withConfig(
    {
      tsconfig: './tsconfig.json',
      outDir: '.pikku',
      lint: { strict: true },
    },
    async () => {
      await mkdir(join(root, 'src', 'services'), { recursive: true })
      await writeFile(oxlintConfigPath, JSON.stringify(oxlint))
      await writeFile(loopPath, LOOP)
      await writeFile(workflowLoopPath, LOOP)
      try {
        await body()
      } finally {
        await rm(oxlintConfigPath, { force: true })
        await rm(join(root, 'src', 'services'), {
          recursive: true,
          force: true,
        })
      }
    }
  )
}

test('lint.strict: the written preset passes setup, an await in a loop warns outside workflow files only', async () => {
  await withStrictApp(newOxlintConfig(undefined, true), async () => {
    const { findings } = await runValidate(root)
    assert.deepStrictEqual(
      findings.filter((finding) => finding.id === 'oxlint-strict'),
      []
    )
    assert.deepStrictEqual(
      findings
        .filter((finding) => finding.id === 'oxlint-eslint-no-await-in-loop')
        .map((finding) => `${finding.severity} ${finding.path}`),
      [`warn ${loopPath}`]
    )
  })
})

test('lint.strict: a config without the preset is refused with oxlint-strict', async () => {
  await withStrictApp(newOxlintConfig(), async () => {
    const { findings } = await runValidate(root)
    const strict = findings.filter((finding) => finding.id === 'oxlint-strict')
    assert.equal(strict.length, 1)
    assert.match(strict[0]!.message, /import\/no-cycle/)
  })
})

/**
 * Written for the test and removed after it: committed, these would fail the
 * repository's own `bun run lint`, which lints `verifiers/`.
 */
const SILENCED = [
  '// @ts-ignore',
  "export const count: number = 'three'",
  'export const loose = (value: any) => value',
  '',
].join('\n')
const silencedPath = join(root, 'src', 'functions', 'silences-the-checker.ts')
const blanketPath = join(root, 'src', 'functions', 'blanket-disable.ts')
const silencedTestPath = join(root, 'src', 'functions', 'silences.test.ts')

const withSilencedApp = async (oxlint: unknown, body: () => Promise<void>) => {
  await writeFile(oxlintConfigPath, JSON.stringify(oxlint))
  await writeFile(silencedPath, SILENCED)
  await writeFile(silencedTestPath, SILENCED)
  await writeFile(blanketPath, '/* eslint-disable */\nexport {}\n')
  try {
    await body()
  } finally {
    await rm(oxlintConfigPath, { force: true })
    await rm(silencedPath, { force: true })
    await rm(silencedTestPath, { force: true })
    await rm(blanketPath, { force: true })
  }
}

const silencedHits = async () => {
  const { findings } = await runValidate(root)
  return findings
    .filter((finding) =>
      /ban-ts-comment|no-explicit-any|no-abusive-eslint-disable/.test(
        finding.id
      )
    )
    .map(
      (finding) =>
        `${finding.severity} ${finding.id} ${finding.path.slice(root.length + 1)}`
    )
    .sort()
}

test('@ts-ignore, any and a blanket disable fail validate, in tests too, without lint.strict', async () => {
  await withSilencedApp(newOxlintConfig(), async () => {
    assert.deepStrictEqual(await silencedHits(), [
      'error oxlint-typescript-ban-ts-comment src/functions/silences-the-checker.ts',
      'error oxlint-typescript-ban-ts-comment src/functions/silences.test.ts',
      'error oxlint-typescript-no-explicit-any src/functions/silences-the-checker.ts',
      'error oxlint-typescript-no-explicit-any src/functions/silences.test.ts',
      'error oxlint-unicorn-no-abusive-eslint-disable src/functions/blanket-disable.ts',
    ])
  })
})

test('a config that drops the unicorn plugin, or lets @ts-ignore through, is refused', async () => {
  const config = newOxlintConfig() as {
    plugins: string[]
    rules: Record<string, unknown>
  }
  await withSilencedApp(
    {
      ...config,
      plugins: ['typescript'],
      rules: {
        ...config.rules,
        'typescript/ban-ts-comment': ['error', { 'ts-ignore': false }],
      },
    },
    async () => {
      const { findings } = await runValidate(root)
      const missing = findings.filter(
        (finding) => finding.id === 'oxlint-rule-missing'
      )
      assert.equal(missing.length, 1)
      assert.match(missing[0]!.message, /"unicorn" plugin is not in "plugins"/)
      assert.match(missing[0]!.message, /"ts-ignore" is false/)
    }
  )
})

test('a binary outside Git LFS is reported, and an unfetched pointer fails a strict run', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pikku-validate-lfs-'))
  const lfs = async (strict = false) =>
    (
      await runValidate(dir, {
        strict,
        skipTypecheck: true,
        skipDeployChecks: true,
      })
    ).findings.filter((finding) => finding.id.startsWith('git-lfs'))
  const git = (...args: string[]) =>
    assert.strictEqual(spawnSync('git', args, { cwd: dir }).status, 0)
  try {
    await writeFile(join(dir, 'package.json'), '{"name":"lfs-fixture"}')
    await writeFile(join(dir, 'pikku.config.json'), '{}')
    await writeFile(join(dir, 'logo.png'), 'image bytes')
    git('init', '-q')
    git('add', '-A')

    const raw = await lfs()
    assert.ok(raw.some((f) => f.id === 'git-lfs-untracked-file'))
    assert.ok(raw.every((f) => f.severity !== 'error'))

    await writeFile(
      join(dir, 'logo.png'),
      `version https://git-lfs.github.com/spec/v1\noid sha256:${'a'.repeat(64)}\nsize 3\n`
    )
    const pointer = async (strict: boolean) =>
      (await lfs(strict)).find((f) => f.id === 'git-lfs-pointer')?.severity
    assert.strictEqual(await pointer(false), 'warn')
    assert.strictEqual(await pointer(true), 'error')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('the factory receives a logger, variables and secrets when no host passes them', async () => {
  const { createSingletonServices } = await import('./src/services.js')
  const services = await createSingletonServices({}, {})
  assert.strictEqual(typeof services.logger.info, 'function')
  assert.strictEqual(typeof services.variables.get, 'function')
  assert.strictEqual(typeof services.secrets.getSecret, 'function')
})

test('on Bun an app with no oxlint installed is linted, and passes the setup check', async () => {
  const app = await mkdtemp(join(tmpdir(), 'pikku-validate-bun-'))
  try {
    await mkdir(join(app, 'src'))
    await writeFile(join(app, 'pikku.config.json'), '{}')
    await writeFile(join(app, 'package.json'), '{"name":"app"}')
    // the config's jsPlugins entry resolves through the app's own @pikku/cli
    await mkdir(join(app, 'node_modules/@pikku'), { recursive: true })
    await symlink(
      fileURLToPath(new URL('../../packages/cli', import.meta.url)),
      join(app, 'node_modules/@pikku/cli')
    )
    await writeFile(
      join(app, 'tsconfig.json'),
      '{"compilerOptions":{"strict":true,"noEmit":true},"include":["src"]}'
    )
    await writeFile(
      join(app, '.oxlintrc.json'),
      JSON.stringify(newOxlintConfig())
    )
    await writeFile(
      join(app, 'src/webhook.ts'),
      [
        'declare function verify(sig: string): Promise<boolean>',
        "export const handle = (sig: string) => (!verify(sig) ? 'no' : 'yes')",
        '',
      ].join('\n')
    )
    const validate = import.meta.resolve('@pikku/cli/validate')
    const { stdout, stderr } = spawnSync(
      'bun',
      [
        '-e',
        `const { runValidate } = await import(${JSON.stringify(validate)})
const { findings } = await runValidate(${JSON.stringify(app)})
console.log('IDS ' + findings.map((f) => f.id).filter((id) => id.startsWith('oxlint-')).join(' '))`,
      ],
      { cwd: root, encoding: 'utf8' }
    )
    assert.match(
      stdout,
      /^IDS oxlint-typescript-no-misused-promises$/m,
      stdout + stderr
    )
  } finally {
    await rm(app, { recursive: true, force: true })
  }
})
