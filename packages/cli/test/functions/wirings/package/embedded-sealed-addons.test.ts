import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { embeddedSealedAddons } from '../../../../src/functions/wirings/package/embedded-sealed-addons.js'

const root = mkdtempSync(join(tmpdir(), 'embedded-sealed-'))
after(() => rmSync(root, { recursive: true }))

const install = (name: string, extension?: string) => {
  const dir = join(root, 'node_modules', name)
  const meta = join(dir, 'dist/.pikku/addon/console')
  mkdirSync(meta, { recursive: true })
  writeFileSync(join(dir, 'package.json'), '{}')
  writeFileSync(
    join(meta, 'pikku-addon-meta.gen.json'),
    JSON.stringify({ package: { extension } })
  )
}

test('an app may embed every addon but a sealed one', () => {
  writeFileSync(join(root, 'package.json'), '{}')
  install('addon-shop', 'embedded')
  install('addon-stripe')
  install('addon-lab', 'sealed')
  const wired = new Map([
    ['shop', { package: 'addon-shop' }],
    ['stripe', { package: 'addon-stripe' }],
    ['gone', { package: 'addon-gone' }],
    ['lab', { package: 'addon-lab' }],
    ['labThere', { package: 'addon-lab', remote: true }],
  ])
  const refused = embeddedSealedAddons(root, wired)
  assert.equal(refused.length, 1)
  assert.match(refused[0]!, /'lab': addon-lab runs sealed/)
})
