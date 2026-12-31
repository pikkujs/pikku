import { strict as assert } from 'assert'
import { describe, test } from 'node:test'
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getInitialInspectorState } from '@pikku/inspector'
import { writeCaches } from '../../../../src/functions/wirings/caches/pikku-command-caches.js'
import { CLILogger } from '../../../../src/services/cli-logger.service.js'

const logger = new CLILogger({ logLogo: false, silent: true })

const project = () => {
  const root = mkdtempSync(join(tmpdir(), 'pikku-caches-'))
  const dir = join(root, '.pikku', 'caches')
  return {
    root,
    dir,
    config: (addon: boolean) => ({
      addon,
      cachesFile: join(dir, 'pikku-caches.gen.ts'),
      cachesMetaJsonFile: join(dir, 'pikku-caches-meta.gen.json'),
      packageMappings: {},
    }),
  }
}

describe('pikkuCaches', () => {
  test('an addon that uses no cache gets no caches output at all', async () => {
    const { root, dir, config } = project()
    await writeCaches(logger, config(true), getInitialInspectorState(root))
    assert.equal(existsSync(dir), false)
  })

  test('and an earlier caches output of that addon is removed', async () => {
    const { root, dir, config } = project()
    mkdirSync(dir, { recursive: true })
    writeFileSync(config(true).cachesFile, '')
    writeFileSync(config(true).cachesMetaJsonFile, '{}')
    await writeCaches(logger, config(true), getInitialInspectorState(root))
    assert.deepEqual(readdirSync(dir), [])
  })

  test('an addon whose functions destructure cache gets its typed cache', async () => {
    const { root, config } = project()
    const state = getInitialInspectorState(root)
    state.serviceAggregation.requiredServices.add('cache')
    await writeCaches(logger, config(true), state)
    assert.equal(existsSync(config(true).cachesFile), true)
  })

  test('an application always gets one', async () => {
    const { root, config } = project()
    await writeCaches(logger, config(false), getInitialInspectorState(root))
    assert.equal(existsSync(config(false).cachesFile), true)
  })
})
