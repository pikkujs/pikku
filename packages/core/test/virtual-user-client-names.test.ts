import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const srcRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../src')

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry)
    return statSync(path).isDirectory()
      ? sourceFiles(path)
      : /\.(ts|json)$/.test(entry)
        ? [path]
        : []
  })

/**
 * A virtual user no longer depends on a scenario, so the client it is driven
 * through must not carry the `Scenario` prefix it had before virtual users
 * were named as such. These names were cut over with no alias.
 */
const RETIRED = [
  'ScenarioVirtualUser',
  'ScenarioVirtualUsers',
  'ScenarioVirtualUserOf',
  'ScenarioHttpResponse',
  'ScenarioInvokeOptions',
  'ScenarioRpcMap',
  'readScenarioHttpResponse',
  'ScenarioCookieJar',
]

describe('the virtual user client is named for what it is', () => {
  test('no retired Scenario* name survives in core source or the public surface', () => {
    const offenders: string[] = []
    for (const file of sourceFiles(srcRoot)) {
      const text = readFileSync(file, 'utf8')
      for (const name of RETIRED) {
        if (new RegExp(`\\b${name}\\b`).test(text)) {
          offenders.push(`${file}: ${name}`)
        }
      }
    }
    assert.deepEqual(offenders, [])
  })

  test('@pikku/core/virtual-user exports the new helpers and not the old ones', async () => {
    const virtualUser: Record<string, unknown> =
      await import('../src/wirings/virtual-user/index.js')
    assert.equal(typeof virtualUser.readVirtualUserHttpResponse, 'function')
    assert.equal(typeof virtualUser.createCookieJar, 'function')
    assert.ok(!('readScenarioHttpResponse' in virtualUser))
    // A scenario-authoring helper: it lives in @pikku/test/scenario.
    assert.ok(!('postScenarioJson' in virtualUser))
  })

  test('the public surface lists the renamed helper', () => {
    const surface = readFileSync(join(srcRoot, 'public-surface.json'), 'utf8')
    assert.match(surface, /"readVirtualUserHttpResponse"/)
    assert.doesNotMatch(surface, /"readScenarioHttpResponse"/)
    assert.doesNotMatch(surface, /"postScenarioJson"/)
  })
})
