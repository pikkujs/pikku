#!/usr/bin/env node
// The compiled `pikku` must be able to run `scenario mutate`. `bun build
// --compile` succeeds even when something reads a file, resolves a package or
// restarts the CLI in a way the binary cannot, so only running it proves this.
//
// 1. Mutants are generated in a directory with no node_modules, so nothing can
//    come from this repository's install.
// 2. A whole run happens in verifiers/scenario-mutate: codegen, migrations, a
//    spawned server, tsc and a scenario, each of them the binary starting itself
//    or loading the project's packages. Needs the packages built, and
//    PIKKU_INSPECTOR_RS_BIN where @pikku/inspector-go has no prebuilt binary.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const suffix = `${process.platform === 'win32' ? 'windows' : process.platform}-${process.arch}`
const binary = resolve(
  import.meta.dirname,
  `../packages/cli/release/binaries/pikku-${suffix}`
)

const project = mkdtempSync(join(tmpdir(), 'pikku-binary-mutants-'))
try {
  mkdirSync(join(project, 'src'))
  const files = {
    'package.json': JSON.stringify({ name: 'mutants', type: 'module' }),
    'tsconfig.json': JSON.stringify({ include: ['src'] }),
    'pikku.config.json': JSON.stringify({
      rootDir: '.',
      tsconfig: './tsconfig.json',
      backends: { api: { filter: {} } },
    }),
    'src/add.ts': 'export const add = (a: number, b: number) => a + b\n',
  }
  for (const [name, content] of Object.entries(files))
    writeFileSync(join(project, name), content)

  const output = execFileSync(
    binary,
    ['scenario', 'mutate', 'local', '--files', 'src/*.ts', '--list'],
    { cwd: project, encoding: 'utf8', timeout: 120_000 }
  )
  if (!/src\/add\.ts:1\s+ArithmeticOperator .*a - b/.test(output)) {
    console.error(`The binary did not list the expected mutant:\n${output}`)
    process.exit(1)
  }
  console.log('The compiled pikku generates mutants.')
} finally {
  rmSync(project, { recursive: true, force: true })
}

const verifier = resolve(import.meta.dirname, '../verifiers/scenario-mutate')
const pikku = (...args) => {
  try {
    return execFileSync(binary, args, {
      cwd: verifier,
      encoding: 'utf8',
      stdio: 'pipe',
      timeout: 300_000,
      maxBuffer: 64 * 1024 * 1024,
    })
  } catch (error) {
    console.error(
      `\`pikku ${args.join(' ')}\` failed from the binary:\n${error.stdout ?? ''}${error.stderr ?? ''}`
    )
    process.exit(1)
  }
}
pikku('all')
pikku('db', 'migrate')
// The first three mutants hold one the scenario catches and two that do not
// type-check, so --min-score 100 passes only when that kill happens.
const run = pikku(
  'scenario',
  'mutate',
  'local',
  '--files',
  'src/functions/arithmetic.functions.ts',
  '--flows',
  'arithmeticScenario',
  '--max-mutants',
  '3',
  '--min-score',
  '100'
)
if (!/ArithmeticOperator → killed/.test(run)) {
  console.error(`The binary ran no mutant to a kill:\n${run}`)
  process.exit(1)
}
console.log('The compiled pikku runs a mutation test.')
