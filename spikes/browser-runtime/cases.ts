import { join } from 'node:path'
import { buildBrowser } from './build.js'

for (const name of [
  'named-schema',
  'shorthand',
  'shared-schema',
  'node-used',
  'node-unused',
]) {
  const r = await buildBrowser(
    [join(import.meta.dir, `cases/${name}.ts`)],
    join(import.meta.dir, `.out-${name}`)
  )
  if (!r.success) {
    console.log(name, 'FAILED:', r.logs.map((l) => l.message).join(' | '))
    continue
  }
  const code = await r.outputs[0]!.text()
  console.log(
    name,
    code.length,
    'bytes, zod:',
    /ZodError|invalid_type/.test(code)
  )
}
