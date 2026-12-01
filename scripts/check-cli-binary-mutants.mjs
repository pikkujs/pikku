#!/usr/bin/env node
// The compiled `pikku` must be able to generate mutants. `bun build --compile`
// succeeds even when a dependency reads a file or resolves a package at runtime
// that the binary does not carry, so only running it proves this. It runs in a
// directory with no node_modules, which is what a Homebrew install has.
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
