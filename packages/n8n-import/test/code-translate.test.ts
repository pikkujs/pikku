import { test } from 'node:test'
import assert from 'node:assert/strict'
import { translateCodeNode, extractNodeRefs } from '../src/code-translate.js'
import type { ParsedNode } from '../src/types.js'

const codeNode = (
  parameters: Record<string, unknown>,
  typeShort = 'code'
): ParsedNode => ({
  id: '1',
  name: 'Score',
  nodeId: 'score',
  type: `n8n-nodes-base.${typeShort}`,
  typeShort,
  parameters,
  disabled: false,
  role: 'code',
  rpcName: 'codeStubScore',
})

test('a pure runOnceForAllItems body is translatable in "all" mode', () => {
  const t = translateCodeNode(
    codeNode({
      jsCode: 'return items.map(i => ({ json: { x: i.json.v * 2 } }))',
    })
  )
  assert.equal(t.translatable, true)
  assert.equal(t.translatable && t.mode, 'all')
})

test('mode runOnceForEachItem is translatable in "each" mode', () => {
  const t = translateCodeNode(
    codeNode({
      mode: 'runOnceForEachItem',
      jsCode: '$json.x = 1; return $input.item',
    })
  )
  assert.equal(t.translatable, true)
  assert.equal(t.translatable && t.mode, 'each')
})

test('a legacy functionItem node is translated per-item', () => {
  const t = translateCodeNode(
    codeNode({ functionCode: 'item.json.x = 1;\nreturn item' }, 'functionItem')
  )
  assert.equal(t.translatable, true)
  assert.equal(t.translatable && t.mode, 'each')
})

test('require() bails to a stub', () => {
  const t = translateCodeNode(
    codeNode({ jsCode: "const _ = require('lodash'); return items" })
  )
  assert.equal(t.translatable, false)
  assert.equal(!t.translatable && /require/.test(t.reason), true)
})

test('a static cross-node reference is translatable and reports the ref', () => {
  const t = translateCodeNode(
    codeNode({ jsCode: 'return [{ json: { v: $("Other").item.json.v } }]' })
  )
  assert.equal(t.translatable, true)
  assert.deepEqual(t.translatable && t.refs, ['Other'])
})

test('$node["X"] and $("Y") refs are both collected, deduped', () => {
  assert.deepEqual(
    extractNodeRefs('$("A").first().json.x + $node["B"].json.y + $("A").all()'),
    ['A', 'B']
  )
})

test('a dynamic node reference ($(expr)) bails to a stub', () => {
  assert.equal(
    translateCodeNode(codeNode({ jsCode: 'const n = "X"; return $(n).all()' }))
      .translatable,
    false
  )
  assert.equal(
    translateCodeNode(codeNode({ jsCode: 'return $node[key].json' }))
      .translatable,
    false
  )
})

test('$env is translatable (maps to the variables service, not a bail)', () => {
  assert.equal(
    translateCodeNode(
      codeNode({ jsCode: 'return [{ json: { k: $env.KEY } }]' })
    ).translatable,
    true
  )
})

test('await and fetch each bail (side effects)', () => {
  assert.equal(
    translateCodeNode(codeNode({ jsCode: 'await x(); return items' }))
      .translatable,
    false
  )
  assert.equal(
    translateCodeNode(codeNode({ jsCode: 'await fetch(u); return []' }))
      .translatable,
    false
  )
})

test('empty code and non-JS languages bail', () => {
  assert.equal(
    translateCodeNode(codeNode({ jsCode: '   ' })).translatable,
    false
  )
  assert.equal(
    translateCodeNode(
      codeNode({ language: 'python', pythonCode: 'return items' })
    ).translatable,
    false
  )
})

test('a `.import(` method call is not mistaken for an ES import', () => {
  const t = translateCodeNode(
    codeNode({ jsCode: 'return items.map(i => db.import(i.json))' })
  )
  assert.equal(t.translatable, true)
})

// Stub standing in for the injected `@pikku/inspector-go` parser.
const stubHasSyntaxError = (source: string) =>
  source.includes('<!--') || /\b0\d+\b/.test(source)

test('an octal literal (valid JS, invalid TS) bails to a stub', () => {
  const t = translateCodeNode(
    codeNode({
      jsCode: 'const chatId = 00000000;\nreturn [{ json: { chatId } }]',
    }),
    stubHasSyntaxError
  )
  assert.equal(t.translatable, false)
  assert.equal(!t.translatable && /TypeScript/.test(t.reason), true)
})

test('an injected syntax check bails a body it rejects to a stub', () => {
  const node = codeNode({
    jsCode: 'const a = 1;\n<!-- Modify the HTML -->\nreturn [{ json: { a } }]',
  })
  const t = translateCodeNode(node, stubHasSyntaxError)
  assert.equal(t.translatable, false)
  assert.equal(!t.translatable && /TypeScript/.test(t.reason), true)
})

test('the syntax check is skipped when none is injected', () => {
  const t = translateCodeNode(
    codeNode({ jsCode: 'const a = 1;\n<!-- x -->\nreturn [{ json: { a } }]' })
  )
  assert.equal(t.translatable, true)
})

test('the injected check receives the body wrapped in its emitted function', () => {
  let seen = ''
  translateCodeNode(codeNode({ jsCode: 'return items' }), (src) => {
    seen = src
    return false
  })
  assert.equal(seen, 'async function __n8n(){\nreturn items\n}')
})

test('a body with only undefined n8n identifiers stays translatable (semantic, not syntactic)', () => {
  const t = translateCodeNode(
    codeNode({ jsCode: 'return [{ json: { v: $("Other").first().json.v } }]' })
  )
  assert.equal(t.translatable, true)
})
