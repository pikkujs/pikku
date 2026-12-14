/**
 * Runs every case in cases.ts through both inspector engines and asserts the
 * typesMap and the generated schemas are identical.
 *
 *   PIKKU_PARITY_GO_BIN=... PIKKU_PARITY_RS_BIN=... bun test inspector-parity/schema-cases
 *
 * The binaries default to packages/inspector-go/bin/pikku-inspect and
 * packages/inspector-rust/{bin,target/release}/pikku-inspect-rs. With neither
 * present the suite is skipped.
 */
import { describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { cases, TSCONFIG, type Case } from './cases.ts'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

const firstExisting = (...paths: (string | undefined)[]) =>
  paths.find((p) => p && existsSync(p))

const GO = firstExisting(
  process.env.PIKKU_PARITY_GO_BIN,
  join(ROOT, 'packages/inspector-go/bin/pikku-inspect')
)
const RS = firstExisting(
  process.env.PIKKU_PARITY_RS_BIN,
  join(ROOT, 'packages/inspector-rust/bin/pikku-inspect-rs'),
  join(ROOT, 'packages/inspector-rust/target/release/pikku-inspect-rs')
)

interface Outcome {
  exit: number | null
  schemas: unknown
  typesMap: unknown
  diagnostics: string[]
  stderr: string
}

const writeProject = (c: Case): string => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'schema-parity-')))
  const put = (rel: string, text: string) => {
    mkdirSync(dirname(join(dir, rel)), { recursive: true })
    writeFileSync(join(dir, rel), text)
  }
  put('tsconfig.json', TSCONFIG)
  put('package.json', '{ "name": "schema-parity-case", "type": "module" }')
  for (const [rel, text] of Object.entries(c.files)) put(rel, text)
  if (c.zod) {
    mkdirSync(join(dir, 'node_modules'), { recursive: true })
    symlinkSync(
      realpathSync(join(ROOT, 'node_modules/zod')),
      join(dir, 'node_modules/zod')
    )
  }
  for (const [pkg, files] of Object.entries(c.packages ?? {}))
    for (const [rel, text] of Object.entries(files))
      put(join('node_modules', pkg, rel), text)
  return dir
}

const run = (bin: string, dir: string, c: Case): Outcome => {
  const routeFiles = Object.keys(c.files)
    .filter((f) => f.endsWith('.ts'))
    .sort()
    .map((f) => join(dir, f))
  const tsconfig = join(dir, 'tsconfig.json')
  const request = {
    routeFiles,
    options: {
      rootDir: dir,
      tsconfig,
      schemaConfig: { tsconfig, ...c.schemaConfig },
    },
  }
  const res = spawnSync(bin, ['--stdin'], {
    input: JSON.stringify(request),
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    timeout: 120_000,
  })
  const strip = (s: string) => s.split(dir).join('<DIR>')
  // A response that is not JSON, carries a top-level `error`, or has no `state`
  // means the inspector never produced a result. Comparing two empty outcomes
  // would pass vacuously, so refuse them here.
  let body: any
  try {
    body = JSON.parse(res.stdout)
  } catch (e) {
    throw new Error(
      `${bin} returned non-JSON output (exit ${res.status}): ${strip(res.stderr ?? '').slice(0, 500)}`
    )
  }
  if (body?.error)
    throw new Error(`${bin} reported an error: ${JSON.stringify(body.error)}`)
  if (!body?.state || typeof body.state !== 'object')
    throw new Error(`${bin} response has no \`state\` (exit ${res.status})`)
  return {
    exit: res.status,
    schemas: body.state?.schemas,
    typesMap: body.state?.functions?.typesMap,
    diagnostics: (body.diagnostics ?? []).map(
      (d: any) => `${d.level} ${strip(d.message ?? '')}`
    ),
    stderr: strip(res.stderr ?? ''),
  }
}

/** Schema diagnostics only; the scaffolding every case lacks and unrelated warnings are not compared. */
const schemaDiagnostics = (o: Outcome) =>
  o.diagnostics.filter((d) =>
    /PKU4[56]\d|never generated|admits (anything|nothing)|Error generating schema/.test(
      d
    )
  )

const ordered = (v: unknown) => JSON.stringify(v, null, 1)

describe.skipIf(!GO || !RS)('schema generation parity (Go vs Rust)', () => {
  test('case names are unique', () => {
    const names = cases.map((c) => `${c.group}/${c.name}`)
    expect(new Set(names).size).toBe(names.length)
  })

  for (const c of cases) {
    test(`${c.group}: ${c.name}`, () => {
      const dir = writeProject(c)
      try {
        const go = run(GO!, dir, c)
        const rs = run(RS!, dir, c)

        // Neither engine may crash, and a generator failure is a diagnostic
        // on stdout, never a panic on stderr.
        expect(go.exit).toBe(0)
        expect(rs.exit).toBe(0)
        expect(rs.stderr).not.toContain('panicked')

        if (c.allowDifference) {
          expect(
            ordered([go.schemas, go.typesMap, schemaDiagnostics(go)]) ===
              ordered([rs.schemas, rs.typesMap, schemaDiagnostics(rs)]),
            `allowDifference is stale: the engines now agree (${c.allowDifference.reason})`
          ).toBe(false)
          return
        }

        expect(schemaDiagnostics(rs)).toEqual(schemaDiagnostics(go))
        expect(ordered(rs.typesMap)).toBe(ordered(go.typesMap))
        expect(ordered(rs.schemas)).toBe(ordered(go.schemas))

        // Agreeing is not enough: the case must generate every schema it names.
        if (c.expectDiagnostics) expect(schemaDiagnostics(rs)).not.toEqual([])
        else expect(schemaDiagnostics(rs)).toEqual([])
        const text = JSON.stringify(rs.schemas)
        for (const s of c.mustContain ?? []) expect(text).toContain(s)
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    }, 120_000)
  }
})
