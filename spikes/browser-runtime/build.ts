import { builtinModules } from 'node:module'
import { writeFileSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import ts from 'typescript'
import type { BunPlugin } from 'bun'

/**
 * Delete `schema:` from every `defineComponent({...})`, and mark every top-level
 * schema built with Zod as droppable, so one held in a const does not survive.
 */
const stripSchemas: BunPlugin = {
  name: 'pikku-strip-schemas',
  setup(build) {
    build.onLoad({ filter: /\.ts$/ }, ({ path }) => {
      if (path.includes('node_modules')) return undefined
      const source = readFileSync(path, 'utf8')
      const file = ts.createSourceFile(
        path,
        source,
        ts.ScriptTarget.Latest,
        true
      )
      const edits: [number, number, string][] = []
      const zod = new Set<string>()
      const uses = (node: ts.Node): boolean =>
        (ts.isIdentifier(node) && zod.has(node.text)) ||
        Boolean(ts.forEachChild(node, (c) => uses(c) || undefined))
      for (const statement of file.statements) {
        if (ts.isImportDeclaration(statement)) {
          const named = statement.importClause?.namedBindings
          if (statement.moduleSpecifier.getText().slice(1, -1) !== 'zod')
            continue
          if (named && ts.isNamedImports(named))
            for (const e of named.elements) zod.add(e.name.text)
          else if (named) zod.add(named.name.text)
        } else if (ts.isVariableStatement(statement)) {
          for (const d of statement.declarationList.declarations) {
            const init = d.initializer
            if (!init) continue
            const callee = ts.isCallExpression(init)
              ? init.expression.getText()
              : ''
            if (callee === 'defineSystem' || callee === 'defineComponent') {
              edits.push([init.getStart(), init.getStart(), '/* @__PURE__ */ '])
              continue
            }
            if (!uses(init)) continue
            zod.add(d.name.getText())
            edits.push([
              init.getStart(),
              init.end,
              `/* @__PURE__ */ (() => (${init.getText()}))()`,
            ])
          }
        }
      }
      const visit = (node: ts.Node) => {
        if (
          ts.isCallExpression(node) &&
          node.expression.getText() === 'defineComponent' &&
          node.arguments[0] &&
          ts.isObjectLiteralExpression(node.arguments[0])
        ) {
          for (const p of node.arguments[0].properties) {
            if (p.name?.getText() !== 'schema') continue
            const end = source[p.end] === ',' ? p.end + 1 : p.end
            edits.push([p.getStart(), end, ''])
          }
          return
        }
        ts.forEachChild(node, visit)
      }
      visit(file)
      let contents = source
      for (const [from, to, text] of edits.sort((x, y) => y[0] - x[0]))
        contents = contents.slice(0, from) + text + contents.slice(to)
      return { contents, loader: 'ts' }
    })
  },
}

/**
 * Bun polyfills Node builtins silently for browser builds. Keep them external,
 * then fail only if an import of one is still used after tree shaking.
 */
const nodeImports = new Map<string, Set<string>>()
const noNode: BunPlugin = {
  name: 'pikku-no-node',
  setup(build) {
    const names = builtinModules.join('|')
    build.onResolve(
      { filter: new RegExp(`^(node:.*|(${names})(/.*)?)$`) },
      ({ path, importer }) => {
        const from = nodeImports.get(path) ?? new Set()
        nodeImports.set(path, from.add(relative(process.cwd(), importer)))
        return { path, external: true }
      }
    )
  },
}

/** Drop Node imports nothing references, and name the ones something does. */
const pruneNodeImports = (code: string) => {
  const file = ts.createSourceFile('out.js', code, ts.ScriptTarget.Latest, true)
  const imports = file.statements
    .filter(ts.isImportDeclaration)
    .filter((s) =>
      nodeImports.has((s.moduleSpecifier as ts.StringLiteral).text)
    )
  const referenced = new Set<string>()
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node)) return
    if (ts.isIdentifier(node)) referenced.add(node.text)
    ts.forEachChild(node, visit)
  }
  visit(file)
  const used = new Set<string>()
  const dead: ts.ImportDeclaration[] = []
  for (const statement of imports) {
    const clause = statement.importClause
    const named = clause?.namedBindings
    const locals = [
      clause?.name?.text,
      ...(!named
        ? []
        : ts.isNamedImports(named)
          ? named.elements.map((e) => e.name.text)
          : [named.name.text]),
    ].filter(Boolean) as string[]
    if (locals.some((n) => referenced.has(n)))
      used.add((statement.moduleSpecifier as ts.StringLiteral).text)
    else dead.push(statement)
  }
  let pruned = code
  for (const s of dead.reverse())
    pruned = pruned.slice(0, s.getStart()) + pruned.slice(s.end)
  return { code: pruned, used: [...used] }
}

/** Every exported system marked browserCompatible, by file and export name. */
const discover = async (files: string[]) => {
  const found: { file: string; name: string }[] = []
  for (const file of files) {
    for (const [name, value] of Object.entries(await import(resolve(file)))) {
      if ((value as any)?.browserCompatible === true) found.push({ file, name })
    }
  }
  return found
}

export const buildBrowser = async (
  files: string[],
  outdir: string,
  extra = ''
) => {
  const systems = await discover(files)
  const entry = join(import.meta.dir, '.entry.gen.ts')
  writeFileSync(
    entry,
    [
      ...systems.map(
        (s, i) => `import { ${s.name} as s${i} } from '${resolve(s.file)}'`
      ),
      `import { schedule, tick as run } from './runtime/run.js'`,
      `export { load, save } from './runtime/world.js'`,
      `const ordered = schedule([${systems.map((_, i) => `s${i}`)}] as any)`,
      `export const tick = (world: Map<string, any>) => run(ordered, world)`,
      extra,
    ].join('\n')
  )
  nodeImports.clear()
  const result = await Bun.build({
    entrypoints: [entry],
    outdir,
    target: 'browser',
    minify: true,
    plugins: [stripSchemas, noNode],
    throw: false,
  })
  if (!result.success) return result
  const out = result.outputs[0]!.path
  const { code, used } = pruneNodeImports(await result.outputs[0]!.text())
  if (!used.length) {
    writeFileSync(out, code)
    return result
  }
  return {
    success: false,
    outputs: [],
    logs: used.map((name) => ({
      message: `'${name}' is not available in a browser (imported by ${[...(nodeImports.get(name) ?? [])].join(', ')})`,
    })),
  }
}

if (import.meta.main) {
  const result = await buildBrowser(
    [join(import.meta.dir, 'app/systems.ts')],
    join(import.meta.dir, '.out')
  )
  if (!result.success) {
    console.error(result.logs.join('\n'))
    process.exit(1)
  }
  const [out] = result.outputs
  const code = await out!.text()
  console.log(
    `${code.length} bytes, ${Bun.gzipSync(code).length} gzipped, zod: ${/ZodError|invalid_type/.test(code)}`
  )
}
