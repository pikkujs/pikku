// Runtime-only instrumentation. The inspector, the type checker and the
// application on disk always see the original sources. Record the imported
// binding at the expression where it runs, preserving its value and identity.
import ts from 'typescript'

export function instrument(file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const bindings = new Map()
  for (const s of source.statements) {
    if (!ts.isImportDeclaration(s) || s.importClause?.isTypeOnly) continue
    const names = s.importClause?.namedBindings
    if (!names || !ts.isNamedImports(names)) continue
    const spec = s.moduleSpecifier.text
    let mod = spec
      .replace(/^.*\.pikku\/(\w+)\/index\.ts$/, '#pikku/$1')
      .replace(/^#pikku\/addon\//, '#pikku/')
      .replace(/^(#pikku\/[^/]+)\/.*$/, '$1')
      .replace(/^@pikku\/core\/(db|analytics)$/, '#pikku/$1')
    if (!mod.startsWith('#pikku/') && !mod.startsWith('@pikku/')) continue
    for (const b of names.elements)
      if (!b.isTypeOnly)
        bindings.set(b.name.text, mod + ':' + (b.propertyName ?? b.name).text)
  }
  if (!bindings.size) return text
  const edits = []
  function visit(n) {
    if (ts.isImportDeclaration(n) || ts.isTypeNode(n)) return
    if (ts.isIdentifier(n) && bindings.has(n.text)) {
      const p = n.parent
      if (
        ((ts.isCallExpression(p) || ts.isNewExpression(p)) &&
          p.expression === n) ||
        (ts.isBinaryExpression(p) &&
          p.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword &&
          p.right === n) ||
        (ts.isPropertyAccessExpression(p) && p.expression === n) ||
        (ts.isElementAccessExpression(p) && p.expression === n) ||
        (ts.isVariableDeclaration(p) && p.initializer === n) ||
        (ts.isPropertyAssignment(p) && p.initializer === n) ||
        (ts.isCallExpression(p) && p.arguments.includes(n))
      ) {
        const expression =
          'globalThis.__probeUsed(' +
          JSON.stringify(bindings.get(n.text)) +
          ',' +
          n.text +
          ')'
        edits.push([
          n.getStart(source),
          n.end,
          ts.isNewExpression(p) && p.expression === n
            ? '(' + expression + ')'
            : expression,
        ])
      }
    }
    ts.forEachChild(n, visit)
  }
  visit(source)
  for (const [a, b, v] of edits.reverse())
    text = text.slice(0, a) + v + text.slice(b)
  return text
}
