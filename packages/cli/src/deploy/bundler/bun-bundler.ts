/**
 * Bun (Bun.build) bundler backend.
 *
 * Used when the CLI runs under Bun (bun projects). Bun resolves its own `.bun`
 * store / per-workspace symlinks natively — esbuild's `nodePaths` walk assumes a
 * hoisted root and can't — so no esbuild dependency is needed. Bun's metafile
 * does NOT record external imports, so externals are captured via the resolve
 * plugin instead (that capture drives per-unit dependency extraction).
 */

import { writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

import { BaseBundler } from './bundler.js'
import type { CompileInput, CompileResult } from './bundler.interface.js'
import { compileInOwnProcess } from './compile-in-own-process.js'

/**
 * Minimal typing for the subset of Bun's bundler API used here. The CLI does not
 * depend on `@types/bun`, so the `Bun` global is
 * accessed through this structural type rather than the ambient one.
 */
interface BunBuildArtifact {
  kind: string
  path: string
  text(): Promise<string>
}
interface BunMetafile {
  outputs: Record<string, { entryPoint?: string }>
}
interface BunBuildResult {
  success: boolean
  logs: unknown[]
  outputs: BunBuildArtifact[]
  metafile?: BunMetafile
}
interface BunPlugin {
  name: string
  setup(build: {
    onResolve(
      opts: { filter: RegExp; namespace?: string },
      cb: (args: {
        path: string
        importer: string
      }) => { path: string; namespace?: string; external?: boolean } | undefined
    ): void
    onLoad(
      opts: { filter: RegExp; namespace?: string },
      cb: () => { contents: string; loader: string }
    ): void
  }): void
}
interface BunBuildApi {
  build(opts: {
    entrypoints: string[]
    target?: 'browser' | 'node' | 'bun'
    format?: 'esm' | 'cjs' | 'iife'
    minify?:
      | boolean
      | {
          whitespace?: boolean
          identifiers?: boolean
          syntax?: boolean
          keepNames?: boolean
        }
    sourcemap?: 'none' | 'linked' | 'external' | 'inline'
    define?: Record<string, string>
    banner?: string
    external?: string[]
    metafile?: boolean
    splitting?: boolean
    conditions?: string[]
    tsconfig?: string
    naming?: { entry?: string; chunk?: string }
    plugins?: BunPlugin[]
  }): Promise<BunBuildResult>
}

function getBun(): BunBuildApi {
  const bun = (globalThis as { Bun?: BunBuildApi }).Bun
  if (!bun) {
    throw new Error('BunBundler used outside the Bun runtime')
  }
  return bun
}

const escapeRegExp = (s: string): string =>
  s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const pkgHead = (spec: string): string =>
  spec.startsWith('@')
    ? spec.split('/').slice(0, 2).join('/')
    : spec.split('/')[0]

/**
 * Unified resolve plugin. Bun resolves its `.bun` store natively, so this plugin
 * only replicates the option-driven behaviour the esbuild backend gets for free:
 *   - `aliases`: rewrite bare builtins to their `node:`-prefixed form (CF's
 *     nodejs_compat_v2 only resolves prefixed imports).
 *   - stub patterns (dead services + provider `stubModules`): empty module.
 *   - `externals`: keep external (node:*, cloudflare:*, declared npm deps) and
 *     CAPTURE the real npm package names — Bun's metafile omits external
 *     imports, so capture is how per-unit dependency extraction works.
 *
 * The `onResolve` filter is built from exactly those three lists, so the callback
 * only ever runs on a specifier it rewrites. It must never fire and then return
 * undefined to defer to Bun: a deferred bare specifier that resolves through a
 * package.json `exports` subpath (`@pikku/core/workflow`) silently bundles as an
 * empty module, and the worker dies at startup on `ReferenceError: X is not
 * defined` for every binding it exported.
 */
function createBunResolvePlugin(opts: {
  aliases?: Record<string, string>
  externals: string[]
  stubPatterns: RegExp[]
  captured: Set<string>
}): BunPlugin {
  const { aliases, externals, stubPatterns, captured } = opts
  const externalMatchers = externals.map((pat) => {
    if (pat.endsWith('*')) {
      const prefix = pat.slice(0, -1)
      return (s: string) => s.startsWith(prefix)
    }
    return (s: string) => s === pat || s.startsWith(pat + '/')
  })
  const filter = new RegExp(
    [
      ...Object.keys(aliases ?? {}).map((name) => `^${escapeRegExp(name)}$`),
      ...stubPatterns.map((re) => re.source),
      '^node:',
      ...externals.map((pat) =>
        pat.endsWith('*')
          ? `^${escapeRegExp(pat.slice(0, -1))}`
          : `^${escapeRegExp(pat)}($|\\/)`
      ),
    ].join('|')
  )
  return {
    name: 'pikku-bun-resolve',
    setup(build) {
      build.onResolve({ filter }, (args) => {
        let path = args.path
        // Relative / absolute → let Bun resolve natively, unless declared
        // external (a manifest a later `bun build --compile` step fills in).
        if (path.startsWith('.') || path.startsWith('/')) {
          if (externalMatchers.some((m) => m(path))) {
            return { path, external: true }
          }
          return
        }
        // Builtin alias (e.g. crypto → node:crypto).
        if (aliases?.[path]) path = aliases[path]
        // Dead/stubbed modules → empty module.
        if (stubPatterns.some((re) => re.test(path))) {
          return { path, namespace: 'pikku-stub' }
        }
        // node: builtins are always external (covers aliased builtins on CF).
        if (path.startsWith('node:')) return { path, external: true }
        // Provider externals (cloudflare:*, declared npm deps).
        if (externalMatchers.some((m) => m(path))) {
          // Only real npm packages are install-time deps (skip scheme imports).
          if (!path.includes(':') && path !== 'bun') captured.add(pkgHead(path))
          return { path, external: true }
        }
        // Unreachable: the filter above is built from these same three lists.
        return
      })
      // CJS, not `export {}`: the stubbed packages are imported in every shape
      // (`import pg from 'pg'`, `import { PostgresDialect } from 'kysely'`), and
      // an ESM stub fails the build on each one it cannot statically satisfy.
      build.onLoad({ filter: /.*/, namespace: 'pikku-stub' }, () => ({
        contents: 'module.exports = {}',
        loader: 'js',
      }))
    },
  }
}

/**
 * Bun names the entry's output after its source file, but the bundle is written
 * as `bundlePath`: the metafile has to name the file that exists. A lazily
 * imported chunk is an entry point too, and keeps the name it was written under.
 */
export const nameEntryOutput = (
  metafile: BunMetafile,
  name: string
): BunMetafile => ({
  ...metafile,
  outputs: Object.fromEntries(
    Object.entries(metafile.outputs).map(([key, output]) => [
      output.entryPoint &&
      key.endsWith('.js') &&
      !basename(key).startsWith('bundle.chunk-')
        ? name
        : key,
      output,
    ])
  ),
})

export class BunBundler extends BaseBundler {
  async compile(input: CompileInput): Promise<CompileResult> {
    if (input.ownProcess) return compileInOwnProcess(input)
    const captured = new Set<string>()
    const result = await getBun().build({
      entrypoints: [input.entryPath],
      target: input.platform === 'node' ? 'node' : 'browser',
      format: input.format === 'cjs' ? 'cjs' : 'esm',
      // keepNames matches the esbuild bundler, which has always set it. The
      // error→status mapping survives renaming either way — it compares a
      // class against an instance of the SAME consistently-renamed class —
      // but `Function.name` reaches further than that: it is the name every
      // error answers with on the wire, the one an unregistered error is
      // matched by, and what appears in a stack trace someone has to read.
      minify: {
        whitespace: true,
        syntax: true,
        identifiers: input.mangleIdentifiers,
        keepNames: true,
      },
      sourcemap: input.sourcemap ? 'external' : 'none',
      define: input.define,
      banner: input.bannerJs,
      external: input.externals,
      conditions: input.conditions,
      ...(input.tsconfig ? { tsconfig: input.tsconfig } : {}),
      metafile: input.emitMetafile,
      ...(input.splitting
        ? {
            splitting: true,
            naming: { entry: 'bundle.js', chunk: 'bundle.chunk-[hash].js' },
          }
        : {}),
      plugins: [
        createBunResolvePlugin({
          aliases: input.aliases,
          externals: input.externals,
          stubPatterns: input.deadPatterns,
          captured,
        }),
      ],
    })
    if (!result.success) {
      throw new Error(
        `Bun.build failed for unit "${input.unitName}":\n` +
          result.logs.map((l) => String(l)).join('\n')
      )
    }

    const entryArtifact =
      result.outputs.find((o) => o.kind === 'entry-point') ?? result.outputs[0]
    await writeFile(input.bundlePath, await entryArtifact.text(), 'utf-8')
    if (input.splitting) {
      const outDir = dirname(input.bundlePath)
      for (const output of result.outputs) {
        const name = basename(output.path)
        if (!name.startsWith('bundle.chunk-')) continue
        await writeFile(join(outDir, name), await output.text(), 'utf-8')
      }
    }
    if (input.sourcemap) {
      const mapArtifact = result.outputs.find(
        (o) =>
          o.kind === 'sourcemap' &&
          !basename(o.path).startsWith('bundle.chunk-')
      )
      if (mapArtifact) {
        await writeFile(
          `${input.bundlePath}.map`,
          await mapArtifact.text(),
          'utf-8'
        )
      }
    }

    return {
      externalPackages: captured,
      metafileJson:
        input.emitMetafile && result.metafile
          ? JSON.stringify(
              nameEntryOutput(result.metafile, basename(input.bundlePath)),
              null,
              2
            )
          : undefined,
    }
  }
}
