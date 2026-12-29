/**
 * The esbuild bundler backend.
 *
 * Used when a project sets `deploy.bundler` to `"esbuild"`. esbuild resolves deps
 * via `nodePaths` walking up the directory tree, which assumes a flat, hoisted
 * `node_modules` — exactly what yarn/npm produce. For bun's per-workspace
 * symlink layout use `BunBundler` instead (selected in `services.ts`).
 */

import { build, type Plugin } from 'esbuild'
import { basename, dirname, join } from 'node:path'

import { extractExternalPackages } from './dep-extractor.js'
import { BaseBundler } from './bundler.js'
import type { CompileInput, CompileResult } from './bundler.interface.js'

/**
 * esbuild plugin that stubs gen files / modules not needed by this unit,
 * preventing Node-only modules (e.g. LocalMetaService using fs) from being
 * pulled into serverless worker bundles via dynamic imports.
 */
function createDeadModuleStubPlugin(patterns: RegExp[]): Plugin {
  return {
    name: 'pikku-dead-module-stub',
    setup(build) {
      if (patterns.length === 0) return
      const combined = new RegExp(patterns.map((p) => p.source).join('|'))
      build.onResolve({ filter: combined }, (args) => ({
        path: args.path,
        namespace: 'pikku-stub',
      }))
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

export class NodeBundler extends BaseBundler {
  async compile(input: CompileInput): Promise<CompileResult> {
    // Resolve node_modules paths up the directory tree for workspace packages.
    const nodePaths: string[] = []
    let dir = input.projectDir
    while (true) {
      nodePaths.push(join(dir, 'node_modules'))
      const parent = join(dir, '..')
      if (parent === dir) break
      dir = parent
    }

    const result = await build({
      entryPoints: [input.entryPath],
      bundle: true,
      absWorkingDir: input.projectDir,
      nodePaths,
      platform: input.platform,
      conditions: input.conditions,
      format: input.format,
      banner: input.bannerJs ? { js: input.bannerJs } : undefined,
      metafile: true,
      target: 'es2022',
      ...(input.splitting
        ? {
            splitting: true,
            outdir: dirname(input.bundlePath),
            entryNames: basename(input.bundlePath, '.js'),
            chunkNames: 'bundle.chunk-[hash]',
          }
        : { outfile: input.bundlePath }),
      // Minify every deploy bundle — esbuild output ships straight to the
      // runtime (CF Workers / container), tsc is never the bundler. keepNames
      // preserves Function.name / constructor.name so name-based reflection
      // still works.
      //
      // Whitespace and syntax always; identifiers only when this bundle is the
      // shipped artifact. `minify: true` cannot express that — esbuild ORs it
      // over the granular flags, so a `minifyIdentifiers: false` beside it is
      // silently ignored.
      minifyWhitespace: true,
      minifySyntax: true,
      minifyIdentifiers: input.mangleIdentifiers,
      keepNames: true,
      sourcemap: input.sourcemap,
      logLevel: 'warning',
      loader: { '.ts': 'ts' },
      external: input.externals,
      alias: input.aliases,
      define: input.define,
      plugins: [createDeadModuleStubPlugin(input.deadPatterns)],
    })

    return {
      externalPackages: extractExternalPackages(result.metafile),
      metafileJson: input.emitMetafile
        ? JSON.stringify(result.metafile, null, 2)
        : undefined,
    }
  }
}
