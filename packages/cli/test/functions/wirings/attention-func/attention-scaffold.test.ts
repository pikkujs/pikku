import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'

import { installedAttentionCalls } from '../../../../src/functions/wirings/attention-func/find-attention-funcs.js'
import { serializeAttentionFunctions } from '../../../../src/functions/wirings/attention-func/serialize-attention-functions.js'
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
      attentionFuncsMeta: Object.fromEntries(
        widgets.map((w) => [w, { every: '1m', exportedName: 'check' }])
      ),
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

test('calls come from every wired addon that runs here', async () => {
  const calls = await installedAttentionCalls(
    root,
    [
      ['pub', { package: '@acme/published' }],
      ['loc', { package: '@acme/local' }],
      ['far', { package: '@acme/remote', remote: true }],
      ['gone', { package: '@acme/not-installed' }],
    ],
    `/anywhere/${META}`
  )
  assert.deepEqual(
    calls.map((call) => [call.widget, call.rpcName, call.every]),
    [
      ['health.verdict', 'pub:check', '1m'],
      ['deploys.latest', 'loc:check', '1m'],
    ]
  )
})

test('each widget is a literal rpc.invoke inside the bodies that check it', () => {
  const source = serializeAttentionFunctions(
    (name) => `#pikku/${name}`,
    './attention.schemas.gen.js',
    [{ widget: 'a.b', every: '5m', timeout: 2000, rpcName: 'ns:check' }]
  )
  assert.equal(source.match(/rpc!\.invoke\('ns:check', data\)/g)?.length, 2)
  assert.match(source, /every: '5m',\n\s+timeout: 2000,/)
})

test('the widget type is the declared ids, or any string when there are none', () => {
  assert.match(
    serializeAttentionSchemas(['a.b', 'c.d']),
    /AttentionWidget = z\.enum\(\['a\.b', 'c\.d'\]\)/
  )
  assert.match(serializeAttentionSchemas([]), /AttentionWidget = z\.string\(\)/)
})
