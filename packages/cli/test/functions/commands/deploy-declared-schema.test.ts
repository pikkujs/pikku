import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { getInitialInspectorState } from '@pikku/inspector'
import { deployPlan } from '../../../src/functions/commands/deploy-plan.js'

let root: string
const write = (path: string, content: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), content)
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'pikku-declared-'))
})
afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

test('a filtered backend still declares the tables of an addon it never calls', async () => {
  const columns = `{ id: { type: 'key', primaryKey: true } }`
  write('package.json', JSON.stringify({ name: 'x', type: 'module' }))
  write('src/addons.ts', '')
  write(
    'db/tables.ts',
    `export const tables = { item: { columns: ${columns} } }`
  )
  write('db/sqlite/.gitkeep', '')
  write(
    'node_modules/@acme/notes/package.json',
    JSON.stringify({
      name: '@acme/notes',
      version: '1.0.0',
      exports: {
        './package.json': './package.json',
        './.pikku/*': './.pikku/*',
      },
    })
  )
  write(
    'node_modules/@acme/notes/.pikku/db/pikku-db-meta.gen.json',
    JSON.stringify({
      notesEntry: { columns: { id: { type: 'key', primaryKey: true } } },
    })
  )
  write('.pikku/backends/admin/.keep', '')
  write(
    'provider.mjs',
    `export const createAdapter = () => ({
      name: 'fake', deployDirName: 'fake', singleUnit: true, bundlesDeclaredSchema: true,
      generateEntrySource: () => '', generateUnitConfigs: () => new Map(),
      generateInfraManifest: () => null, supportedRuntimes: ['bun'],
    })`
  )

  const state = getInitialInspectorState(root)
  state.rpc.wireAddonDeclarations.set('notes', {
    package: '@acme/notes',
    file: join(root, 'src/addons.ts'),
  } as never)
  state.functions.meta.adminThing = {
    pikkuFuncId: 'adminThing',
    name: 'adminThing',
    tags: ['admin'],
    services: { optimized: true, services: [] },
    wires: { optimized: true, wires: [] },
  } as never
  Object.assign(state.filesAndMethods, {
    pikkuConfigFactory: { file: join(root, 'src/c.ts'), variable: 'c' },
    singletonServicesFactory: { file: join(root, 'src/s.ts'), variable: 's' },
  })

  await deployPlan.func(
    {
      logger: { info() {}, warn() {}, error() {}, debug() {}, critical() {} },
      config: {
        rootDir: root,
        outDir: join(root, '.pikku'),
        sourceDirs: ['src'],
        deploy: {
          providers: {
            fake: pathToFileURL(join(root, 'provider.mjs')).href,
          },
          provider: 'fake',
        },
        backends: { admin: { filter: { tags: ['admin'] } } },
      },
      getInspectorState: async () => state,
      bundler: { bundleUnits: async () => ({ results: [], errors: [] }) },
    } as never,
    {} as never,
    {} as never
  )

  const written = (readdirSync(root, { recursive: true }) as string[]).find(
    (file) => file.endsWith('declared-schema.gen.json')
  )
  assert.ok(written)
  const { declared } = JSON.parse(readFileSync(join(root, written), 'utf-8'))
  assert.deepEqual(declared.tables.map(([table]: [string]) => table).sort(), [
    'item',
    'notes_entry',
  ])
})
