#!/usr/bin/env node
// Every directory under verifiers/ must run in CI.
//
// The matrices were maintained by hand and drifted: `scopes` and
// `feature-flags` were added to the Release matrix but not to the CI one, so
// they only ever ran after a merge — a store double that no longer satisfied
// its interface passed its pull request and turned main red on the release
// commit. Three more verifiers were in neither matrix and had never run at all.
//
// A verifier that runs its own dedicated job is listed in DEDICATED, which is
// the only way out of the matrix.
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

const DEDICATED = new Set([
  'binary',
  'db-vectors',
  'deploy-standalone-nats',
  'deploy-standalone-ssr',
  'fullstack',
  'rate-limits',
])

const WORKFLOWS = ['.github/workflows/full.yml']

// Every name in the `verifiers: >-` block of each matrix group.
const matrixOf = (workflow) => {
  const source = readFileSync(join(ROOT, workflow), 'utf8')
  const groups = [...source.matchAll(/^( +)verifiers: >-\n((?:\1 +\S.*\n)+)/gm)]
  if (groups.length === 0) {
    throw new Error(`${workflow}: no verifier groups found`)
  }
  return groups.flatMap(([, , names]) => names.trim().split(/\s+/))
}

const verifiers = readdirSync(join(ROOT, 'verifiers'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .filter((name) => !DEDICATED.has(name))

const problems = []
for (const workflow of WORKFLOWS) {
  const entries = matrixOf(workflow)
  const matrix = new Set(entries)
  for (const entry of matrix) {
    if (entries.indexOf(entry) !== entries.lastIndexOf(entry)) {
      problems.push(`${workflow} runs '${entry}' in more than one group`)
    }
  }
  for (const verifier of verifiers) {
    if (!matrix.has(verifier)) {
      problems.push(`${workflow} is missing the '${verifier}' verifier`)
    }
  }
  for (const entry of matrix) {
    if (!verifiers.includes(entry)) {
      problems.push(
        `${workflow} names '${entry}', which is not a verifiers/ directory`
      )
    }
  }
}

if (problems.length > 0) {
  console.error('Verifier matrices are out of step with verifiers/:\n')
  for (const problem of problems) {
    console.error(`  • ${problem}`)
  }
  console.error(
    '\nAdd it to a verifier group, or give the verifier its own job and list it in DEDICATED.'
  )
  process.exit(1)
}

console.log(`All ${verifiers.length} verifiers run in CI.`)
