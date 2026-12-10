import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  readProjectPackages,
  runPostgresDriverChecks,
} from '../../../src/functions/validate/postgres-driver-checks.js'

describe('postgres driver checks', () => {
  test('errors when a package depends on pg', () => {
    const findings = runPostgresDriverChecks([
      { path: '/p/package.json', pkg: { dependencies: { pg: '^8.0.0' } } },
    ])
    assert.equal(findings.length, 1)
    assert.equal(findings[0]!.id, 'postgres-driver-node-postgres')
    assert.equal(findings[0]!.severity, 'error')
  })

  test('also catches devDependencies', () => {
    const findings = runPostgresDriverChecks([
      { path: '/p/package.json', pkg: { devDependencies: { pg: '^8.0.0' } } },
    ])
    assert.equal(findings.length, 1)
  })

  test('says nothing for postgres.js', () => {
    const findings = runPostgresDriverChecks([
      {
        path: '/p/package.json',
        pkg: {
          dependencies: { postgres: '^3.4.0', 'kysely-postgres-js': '^2' },
        },
      },
    ])
    assert.deepEqual(findings, [])
  })

  test('reads the root and each workspace package', async () => {
    const root = await mkdtemp(join(tmpdir(), 'pg-driver-'))
    await mkdir(join(root, 'packages', 'functions'), { recursive: true })
    await writeFile(join(root, 'package.json'), '{}')
    await writeFile(
      join(root, 'packages', 'functions', 'package.json'),
      JSON.stringify({ dependencies: { pg: '^8' } })
    )
    const findings = runPostgresDriverChecks(await readProjectPackages(root))
    assert.deepEqual(
      findings.map((f) => f.path),
      [join(root, 'packages', 'functions', 'package.json')]
    )
  })
})
