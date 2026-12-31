/**
 * Every relative import in a built addon's published `.d.ts` must resolve to a
 * file that ships in its `dist`.
 *
 * `tsc` emits declarations for the `.ts` it compiles, but a generated `.d.ts`
 * under `.pikku` is an input, so each addon's build copies those by hand. One
 * it forgets is still imported: `rpc/pikku-rpc-wirings-map.gen.d.ts` imports
 * `../pikku-custom-types.gen.d.js`, and with it missing a consumer under
 * `skipLibCheck` reads every `admin:*` RPC's input and output as `any`, with
 * no error to say so.
 *
 * Runs over the addons the root build produced (`bun run build`).
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const addonsDir = join(repoRoot, 'packages/addon')

const walk = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      return entry.name === 'node_modules' ? [] : walk(path)
    }
    return [path]
  })

const isFile = (path) => existsSync(path) && statSync(path).isFile()

const SPECIFIER =
  /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"](\.{1,2}\/[^'"]+)['"]/g

/** The files TypeScript would try for a relative specifier in a `.d.ts`. */
const candidates = (base) => [
  base,
  base.replace(/\.d\.js$/, '.d.ts'),
  base.replace(/\.js$/, '.d.ts'),
  `${base}.d.ts`,
  join(base, 'index.d.ts'),
]

const addons = readdirSync(addonsDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => join(addonsDir, entry.name))
  .filter((dir) => isFile(join(dir, 'package.json')))

const problems = []
let checked = 0
for (const addon of addons) {
  const { name } = JSON.parse(readFileSync(join(addon, 'package.json'), 'utf8'))
  const dist = join(addon, 'dist')
  if (!existsSync(dist)) {
    problems.push(`${name}: no dist — build it first (bun run build)`)
    continue
  }
  if (existsSync(join(dist, '.pikku/remote/remote'))) {
    problems.push(
      `${name}: rebuilt remote declarations are nested under remote/remote`
    )
  }
  for (const file of walk(dist).filter((f) => f.endsWith('.d.ts'))) {
    const source = readFileSync(file, 'utf8')
    for (const [, specifier] of source.matchAll(SPECIFIER)) {
      checked++
      const base = resolve(dirname(file), specifier)
      if (!candidates(base).some(isFile)) {
        problems.push(
          `${name}: ${relative(addon, file)} imports '${specifier}', which dist does not ship`
        )
      }
    }
  }
}

if (problems.length > 0) {
  console.error([...new Set(problems)].map((p) => `✗ ${p}`).join('\n'))
  process.exit(1)
}
console.log(
  `✓ ${checked} relative imports across ${addons.length} addons' published .d.ts all resolve`
)
