import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'

import { installedAttentionWidgets } from '../../../../src/functions/wirings/attention-func/find-attention-funcs.js'
import { serializeAttentionSchemas } from '../../../../src/functions/wirings/attention-func/serialize-attention-schemas.js'

const META = 'pikku-attention-func-wirings-meta.gen.json'
let root: string

const addon = async (name: string, base: string, widgets: string[]) => {
  const dir = join(root, 'node_modules', name)
  await mkdir(join(dir, base, 'attention'), { recursive: true })
  await writeFile(join(dir, 'package.json'), JSON.stringify({ name }))
  await writeFile(
    join(dir, base, 'attention', META),
    JSON.stringify({
      attentionFuncsMeta: Object.fromEntries(widgets.map((w) => [w, {}])),
    })
  )
}

before(async () => {
  root = await mkdtemp(join(tmpdir(), 'attention-widgets-'))
  await addon('@acme/published', 'dist/.pikku/addon', ['health.verdict'])
  await addon('@acme/local', '.pikku/addon', ['deploys.latest'])
  await addon('@acme/remote', 'dist/.pikku/addon', ['far.away'])
})

after(() => rm(root, { recursive: true, force: true }))

test('widgets come from every wired addon that runs here', async () => {
  const widgets = await installedAttentionWidgets(
    root,
    [
      { package: '@acme/published' },
      { package: '@acme/local' },
      { package: '@acme/remote', remote: true },
      { package: '@acme/not-installed' },
    ],
    `/anywhere/${META}`
  )
  assert.deepEqual(widgets, ['health.verdict', 'deploys.latest'])
})

test('the widget type is the declared ids, or any string when there are none', () => {
  assert.match(
    serializeAttentionSchemas(['a.b', 'c.d']),
    /AttentionWidget = z\.enum\(\['a\.b', 'c\.d'\]\)/
  )
  assert.match(serializeAttentionSchemas([]), /AttentionWidget = z\.string\(\)/)
})
