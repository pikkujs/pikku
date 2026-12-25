import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  installedPikkuPackages,
  isPastRange,
  peerAdvice,
  peerMismatches as mismatchesAfter,
  peerMismatchLine,
} from '../../../src/functions/commands/addon-peers.js'

import { snapshotManifests } from '../../../src/functions/commands/addon-undo.js'

/** The project had core and nothing else of Pikku before. */
const peerMismatches = (app: string, names: string[]) =>
  mismatchesAfter(app, names, new Set(['@pikku/core']))

const tempApp = () => mkdtempSync(join(tmpdir(), 'pikku-addon-peers-'))

const pkg = (
  parent: string,
  name: string,
  version: string,
  rest: Record<string, unknown> = {}
) => {
  const dir = join(parent, 'node_modules', name)
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({ name, version, ...rest })
  )
  return dir
}

const ADDON = '@pikku/addon-valkey'
const addon = {
  dependencies: { '@pikku/redis': '^0.12.32', ioredis: '^6.2.0' },
  peerDependencies: { '@pikku/core': '^0.12.171' },
}
const redis = { peerDependencies: { '@pikku/core': '^0.12.175' } }

describe('peerMismatches', () => {
  test('finds a package the add-on brings in that needs a newer core', () => {
    const app = tempApp()
    pkg(app, '@pikku/core', '0.12.173')
    pkg(app, ADDON, '0.2.0', addon)
    pkg(app, '@pikku/redis', '0.12.34', redis)
    const found = peerMismatches(app, [ADDON])
    assert.deepEqual(found, [
      {
        package: '@pikku/redis',
        version: '0.12.34',
        peer: '@pikku/core',
        required: '^0.12.175',
        found: '0.12.173',
      },
    ])
    assert.equal(
      peerMismatchLine(found[0]!),
      '@pikku/redis@0.12.34 needs @pikku/core ^0.12.175, and this project has 0.12.173'
    )
  })

  test('finds a mismatch of the add-on itself, and a peer that is missing', () => {
    const app = tempApp()
    pkg(app, ADDON, '0.2.0', { peerDependencies: addon.peerDependencies })
    assert.equal(peerMismatches(app, [ADDON])[0]?.found, null)
    pkg(app, '@pikku/core', '0.12.100')
    assert.equal(peerMismatches(app, [ADDON])[0]?.found, '0.12.100')
  })

  test('accepts versions that fit', () => {
    const app = tempApp()
    pkg(app, '@pikku/core', '0.12.173')
    pkg(app, ADDON, '0.2.0', addon)
    pkg(app, '@pikku/redis', '0.12.32', {
      peerDependencies: { '@pikku/core': '^0.12.171' },
    })
    assert.deepEqual(peerMismatches(app, [ADDON]), [])
  })

  test('follows the links of an isolated install', () => {
    const app = tempApp()
    const store = join(app, 'node_modules', '.store')
    const link = (target: string, at: string) => {
      mkdirSync(dirname(at), { recursive: true })
      symlinkSync(target, at, 'dir')
    }
    const core = pkg(join(store, 'core'), '@pikku/core', '0.12.173')
    const real = pkg(join(store, 'valkey'), ADDON, '0.2.0', addon)
    const realRedis = pkg(
      join(store, 'redis'),
      '@pikku/redis',
      '0.12.34',
      redis
    )
    link(real, join(app, 'node_modules', ADDON))
    link(core, join(app, 'node_modules/@pikku/core'))
    link(core, join(store, 'valkey/node_modules/@pikku/core'))
    link(realRedis, join(store, 'valkey/node_modules/@pikku/redis'))
    link(core, join(store, 'redis/node_modules/@pikku/core'))
    assert.deepEqual(
      peerMismatches(app, [ADDON]).map((m) => m.package),
      ['@pikku/redis']
    )
  })

  test('a package with its own newer core is judged by that one', () => {
    const app = tempApp()
    pkg(app, '@pikku/core', '0.12.173')
    pkg(app, ADDON, '0.2.0', addon)
    const own = pkg(app, '@pikku/redis', '0.12.34', redis)
    pkg(own, '@pikku/core', '0.12.175')
    assert.deepEqual(peerMismatches(app, [ADDON]), [])
  })

  test('leaves optional peers, workspace ranges, other packages and loops alone', () => {
    const app = tempApp()
    pkg(app, '@pikku/core', '0.12.173')
    pkg(app, ADDON, '0.2.0', {
      dependencies: { '@pikku/other': '*' },
      peerDependencies: {
        '@pikku/core': 'workspace:*',
        '@pikku/kysely': '^0.12.1',
        react: '^19',
      },
      peerDependenciesMeta: { '@pikku/kysely': { optional: true } },
    })
    pkg(app, '@pikku/other', '1.0.0', { dependencies: { [ADDON]: '*' } })
    assert.deepEqual(peerMismatches(app, [ADDON]), [])
  })

  test('checks a peer that was installed along, not one the project had', () => {
    const app = tempApp()
    pkg(app, '@pikku/core', '0.12.173')
    pkg(app, ADDON, '0.2.0', { peerDependencies: { '@pikku/kysely': '*' } })
    pkg(app, '@pikku/kysely', '0.13.54', redis)
    assert.deepEqual(
      peerMismatches(app, [ADDON]).map((m) => m.package),
      ['@pikku/kysely']
    )
    assert.deepEqual(
      mismatchesAfter(app, [ADDON], installedPikkuPackages(app)),
      []
    )
  })

  test('tells a project past the range from one behind it', () => {
    const mismatch = (found: string | null) => ({
      package: ADDON,
      version: '0.2.0',
      peer: '@pikku/kysely',
      required: '^0.12.1',
      found,
    })
    assert.equal(isPastRange(mismatch('0.13.54')), true)
    assert.equal(isPastRange(mismatch('0.12.0')), false)
    assert.equal(isPastRange(mismatch(null)), false)
    assert.equal(
      peerAdvice([mismatch(null)]),
      'To add it, first install @pikku/kysely'
    )
    assert.match(peerAdvice([mismatch('0.12.0')]), /pikku update --update/)
  })
})

describe('snapshotManifests', () => {
  test('puts files back as they were and removes new ones', () => {
    const app = tempApp()
    const manifest = join(app, 'package.json')
    const had = '{ "dependencies": { "@pikku/addon-valkey": "0.1.0" } }'
    writeFileSync(manifest, had)
    const restore = snapshotManifests([app, app])
    writeFileSync(manifest, '{}')
    writeFileSync(join(app, 'bun.lock'), 'new')
    restore()
    assert.equal(readFileSync(manifest, 'utf8'), had)
    assert.equal(existsSync(join(app, 'bun.lock')), false)
  })
})
