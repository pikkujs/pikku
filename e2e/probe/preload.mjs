import { appendFileSync, readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { instrument } from './instrument.mjs'

const root = realpathSync(process.cwd())
const seen = new Set()
globalThis.__probeUsed = (key, value) => {
  if (seen.has(key)) return value
  seen.add(key)
  appendFileSync(join(root, 'used-symbols.txt'), key + '\n')
  return value
}
Bun.plugin({
  name: 'probe-public-usage',
  setup(build) {
    const paths =
      /\/(packages\/(directory|functions)\/(src|test)\/.*\.ts|db\/tables\.ts|host\.mjs)$/
    const filter = new RegExp(
      '^' + root.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&') + paths.source
    )
    build.onLoad({ filter }, ({ path }) => {
      const code = readFileSync(path, 'utf8')
      return {
        contents: instrument(path, code),
        loader: path.endsWith('.ts') ? 'ts' : 'js',
      }
    })
  },
})
