import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addBackend } from '../../src/utils/backend-scaffold.js'
import { findMainEntry } from '../../src/utils/project-packages.js'

const frontends = { app: { cwd: 'apps/app', dev: { port: 3000 } } }

function fixture(
  config: object = { frontends },
  workspaces: unknown = ['apps/*']
) {
  const root = mkdtempSync(join(tmpdir(), 'pikku-new-backend-'))
  const save = (path: string, value: unknown) =>
    writeFileSync(join(root, path), JSON.stringify(value))
  const read = (path: string) => readFileSync(join(root, path), 'utf8')
  const json = (path: string) => JSON.parse(read(path))
  save('pikku.config.json', config)
  save('package.json', {
    name: '@test/project',
    workspaces,
    dependencies: { '@pikku/core': '0.12.173' },
  })
  save('tsconfig.json', { extends: './apps/app/tsconfig.json' })
  return {
    root,
    save,
    read,
    json,
    close: () => rmSync(root, { recursive: true, force: true }),
  }
}

test('first backend creates one SQLite main package without enabling optional features', (t) => {
  const { root, read, json, close } = fixture()
  t.after(close)
  assert.deepEqual(addBackend(root, 'api'), {
    created: true,
    first: true,
    port: 3001,
  })
  const config = json('pikku.config.json')
  assert.deepEqual(config.frontends, frontends)
  assert.deepEqual(config.backends, {
    api: { filter: {}, dev: { port: 3001 } },
  })
  assert.deepEqual(config.db, { engine: 'sqlite' })
  assert.deepEqual(config.scaffold, {
    pikkuDir: 'packages/functions/src/scaffold',
  })
  assert.equal(findMainEntry(root), join('packages', 'functions'))
  assert.equal(json('package.json').dependencies['@pikku/core'], '0.12.173')
  assert.equal(json('tsconfig.json').extends, './apps/app/tsconfig.json')
  assert.equal(json(config.tsconfig).compilerOptions.strict, true)
  assert.match(read('packages/functions/src/config.ts'), /sqliteDb/)
  assert.match(read('packages/functions/src/services.ts'), /existing.kysely/)
  const deps = json('packages/functions/package.json').dependencies
  assert.ok(deps['@pikku/kysely-sqlite'])
  assert.ok(deps['@standard-schema/spec'])
  assert.equal(deps['better-auth'], undefined)
  assert.equal(existsSync(join(root, 'packages/functions/src/auth.ts')), false)
})

test('retry and second backend preserve the functions and project dependencies', (t) => {
  const { root, json, read, close } = fixture(
    { frontends },
    { packages: ['apps/*', 'packages/*'] }
  )
  t.after(close)
  addBackend(root, 'api')
  const manifest = read('package.json')
  assert.deepEqual(json('package.json').workspaces.packages, [
    'apps/*',
    'packages/*',
  ])
  const config = read('pikku.config.json')
  const file = 'packages/functions/src/services.ts'
  writeFileSync(join(root, file), 'custom services')
  assert.equal(addBackend(root, 'api').created, false)
  assert.equal(read('pikku.config.json'), config)
  addBackend(root, 'jobs')
  assert.deepEqual(json('pikku.config.json').backends, {
    api: { filter: {}, dev: { port: 3001 } },
    jobs: { filter: { tags: ['jobs'] }, dev: { port: 3002 } },
  })
  assert.equal(read(file), 'custom services')
  assert.equal(read('package.json'), manifest)
})

test('adding a backend to an existing project does not replace its db or filters', (t) => {
  const api = { filter: { tags: ['public'] }, dev: { port: 4100 } }
  const { root, json, close } = fixture({
    backends: { api },
    db: { engine: 'postgres' },
  })
  t.after(close)
  addBackend(root, 'internal')
  assert.deepEqual(json('pikku.config.json').backends.api, api)
  assert.equal(json('pikku.config.json').db.engine, 'postgres')
  assert.equal(existsSync(join(root, 'packages/functions')), false)
})

test('invalid names, existing files and custom layouts fail before any mutation', (t) => {
  const { root, save, read, close } = fixture()
  t.after(close)
  for (const name of ['', '../api', 'constructor', 'app'])
    assert.throws(() => addBackend(root, name))
  const original = read('package.json')
  for (const config of [
    { addon: true },
    { frontends, rootDir: 'apps/app' },
    { frontends, db: { engine: 'postgres' } },
    { backends: { api: {} } },
  ]) {
    save('pikku.config.json', config)
    assert.throws(() => addBackend(root, 'jobs'))
    assert.equal(read('pikku.config.json'), JSON.stringify(config))
  }
  save('pikku.config.json', { frontends })
  mkdirSync(join(root, 'packages/functions'), { recursive: true })
  save('packages/functions/package.json', { name: '@existing/functions' })
  assert.throws(() => addBackend(root, 'api'), /overwriting/)
  assert.equal(read('package.json'), original)
  assert.equal(
    read('packages/functions/package.json'),
    '{"name":"@existing/functions"}'
  )
})
