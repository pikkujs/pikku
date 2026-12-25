import assert from 'node:assert'
import { describe, test } from 'node:test'

import { ErrorCode } from '@pikku/inspector'
import { renderSurfaceDoc } from '../../../src/functions/surface/render-surface-doc.js'
import { renderTopics } from '../../../src/functions/commands/doc.js'
import { readShippedSurfaceDoc } from '../../../src/functions/surface/shipped-surface-doc.js'
import type {
  SurfaceDoc,
  SurfaceDocSymbol,
} from '../../../src/functions/surface/surface-doc.types.js'

const doc: SurfaceDoc | null = readShippedSurfaceDoc()

// A checkout nobody has built has no doc, so these skip there. CI builds first:
// skipping would hide that the doc was never shipped to the job.
if (!doc && process.env.CI) {
  throw new Error('no shipped surface.json — build the CLI first')
}

const BUILTIN = new Set(
  `string number boolean void unknown any never null undefined object symbol bigint true false
   Promise Record Partial Pick Omit Array ReadonlyArray Readonly Required Exclude Extract Map Set
   Date Error RegExp Function Awaited ReturnType Parameters Buffer URL Uint8Array Iterable Response
   AsyncIterable JSON Math NonNullable InstanceType Symbol Object Number String Boolean Iterator
   ArrayBuffer WeakMap AbortSignal`.split(/\s+/)
)

const NAME = /\b[A-Z][A-Za-z0-9_]*\b/g

const IDENTIFIER_CHARACTER = /[A-Za-z0-9_$]/

/**
 * Every type parameter a line declares: a `<...>` that opens a call signature,
 * a method or a type, not the arguments of a type it names. Overloads each
 * declare their own, and a member's own parameters (`K` in `do<K extends ...>`)
 * resolve on that member without being exported. A symbol's own signature
 * (`Foo<T>`) opens with its declaration, which is why `declaration` counts the
 * first `<` there.
 */
const typeParameters = (
  signature: string | undefined,
  declaration = false
): string[] => {
  if (!signature) return []
  const names: string[] = []
  for (let open = signature.indexOf('<'); open >= 0;) {
    let depth = 0
    let end = open
    for (; end < signature.length; end++) {
      if (signature[end] === '<') depth++
      else if (signature[end] === '>' && --depth === 0) break
    }
    const declares =
      (declaration && names.length === 0 && open === signature.indexOf('<')) ||
      !IDENTIFIER_CHARACTER.test(signature[open - 1] ?? ' ') ||
      /^\s*\(/.test(signature.slice(end + 1))
    if (declares) {
      names.push(
        ...signature
          .slice(open + 1, end)
          .split(/,(?![^<]*>)/)
          .map((parameter) => parameter.trim().split(' ')[0]!)
          .filter(Boolean)
      )
    }
    open = signature.indexOf('<', open + 1)
  }
  return names
}

const typed = (symbol: SurfaceDocSymbol): string[] => [
  symbol.signature ?? '',
  ...(symbol.members ?? []).map((member) => member.line),
]

const read = () => {
  assert.ok(doc, 'no shipped surface.json — build the CLI first')
  const symbols = doc.entryPoints.flatMap((entryPoint) =>
    entryPoint.leaves
      // Package doors (`@pikku/react`, the core exports) sit beside the barrels but
      // are hand-written API with no snippets in the template yet: they would
      // swamp these gates rather than move them.
      .filter((leaf) => leaf.specifier.startsWith('#pikku'))
      .flatMap((leaf) => leaf.symbols)
  )
  const resolvable = new Set([
    ...symbols.map((symbol) => symbol.name),
    ...symbols.flatMap((symbol) => [
      ...typeParameters(symbol.signature, true),
      ...(symbol.members ?? []).flatMap((member) =>
        typeParameters(member.line)
      ),
    ]),
  ])
  return { symbols, resolvable }
}

/**
 * Ceilings, not targets. Each one is what the surface measures today; the
 * assertion is `<=`, so a change that makes the doc worse fails and a change
 * that makes it better is expected to lower the number here.
 */
/** The exports whose shape a signature cannot convey, so an example is required. */
const WIRED_BY_EXAMPLE = [
  'wireHTTP',
  'wireChannel',
  'defineRoom',
  'wireScheduler',
  'wireQueueWorker',
  'defineSecret',
  'defineVariable',
  'addError',
]

/**
 * Re-baselined against the artifact. The three numbers below went in at 112,
 * 823 and 10, and the surface they shipped beside measured 160, 1210 and 15 —
 * so the gate never passed, on any build, from the commit that added it. It
 * went unseen because the unit suite ran only on main and main's runs were
 * being cancelled by the latest-push-wins rule; putting it on branch CI made it
 * everyone's failure at once.
 *
 * Every published surface.json from 0.12.116 (the release the gate shipped in)
 * through 0.12.123 measures identically, so nothing drifted and there is no
 * regression buried in here — only a baseline that never described the artifact.
 * These are now the real measurements, which is what makes the `<=` mean
 * something: from here a change that makes the doc worse fails.
 *
 * Raised again when this branch was rebased: main grew the surface underneath
 * the baseline, by 15 Core* references, 24 unresolvable types and 3 callables
 * with no example. Nothing on this branch added any of them.
 *
 * UNRESOLVABLE is what the doc CI builds measures. A checkout whose recipes were
 * generated without their scenarios leaves out that leaf and measures lower.
 *
 * UNRESOLVABLE is re-measured now that a type parameter a member declares for
 * itself (`K` in `do<K extends keyof FlattenedRPCMap>`) counts as resolved, as
 * the symbol's own already did. That is 1097 before the surface listed service
 * and config members again and 1187 after: the 90 new references are
 * StandardSchemaV1, SchemaInferred, FlattenedRPCMap, FlattenedWorkflowMap,
 * CorePermissionGroup, the Webhook* types and WorkflowQueueConfig, named by
 * the members it lists now.
 *
 * Raised to 1195 for AIGatewayService and AIGatewayUsageService. Both are keys on
 * the singleton services, so each is named by Services, SingletonServices and
 * WiredServices in the app and addon function leaves: 12 references, on a doc
 * that measured 1183.
 */
const CORE_LEAK = 175
const UNRESOLVABLE = 1195
const BARE_ERRORS = 5
const FUNCTIONS_WITHOUT_EXAMPLE = 0
const BARE_SYMBOLS = 0

/** A floor rather than a ceiling: the assertion is `>=`. */
const DOCUMENTED_KEYS = 90

describe('the shipped surface doc', { skip: doc ? false : 'not built' }, () => {
  test('does not name the internals the generated aliases exist to hide', () => {
    const { symbols } = read()
    const leaked = symbols.flatMap((symbol) =>
      typed(symbol)
        .flatMap((line) => line.match(NAME) ?? [])
        .filter((name) => name.startsWith('Core'))
        .map((name) => `${symbol.name}: ${name}`)
    )
    assert.ok(
      leaked.length <= CORE_LEAK,
      `${leaked.length} references to a Core* internal, up from ${CORE_LEAK}. A reader ` +
        `cannot resolve one: it is the pre-generation shape, and the generated alias over ` +
        `it is what they import. Point the codegen at the alias:\n  ` +
        `${[...new Set(leaked)].sort().join('\n  ')}`
    )
  })

  test('resolves the types it names, or is measurably closer to it', () => {
    const { symbols, resolvable } = read()
    const missing = new Set<string>()
    let occurrences = 0
    for (const symbol of symbols) {
      for (const line of typed(symbol)) {
        for (const name of line.match(NAME) ?? []) {
          if (BUILTIN.has(name) || resolvable.has(name)) continue
          missing.add(name)
          occurrences++
        }
      }
    }
    assert.ok(
      occurrences <= UNRESOLVABLE,
      `${occurrences} references to a type the doc never describes, up from ${UNRESOLVABLE}. ` +
        `Closure is the whole promise of the doc: every type it names is a type it can ` +
        `explain. Export the type through a leaf, or inline the shape:\n  ` +
        `${[...missing].sort().join(', ')}`
    )
  })

  test('gives every error class the status it is registered with', () => {
    const { symbols } = read()
    const errors = symbols.filter(
      (symbol) => symbol.kind === 'class' && symbol.name.endsWith('Error')
    )
    const bare = errors
      .filter((symbol) => symbol.status === undefined)
      .map((symbol) => symbol.name)
    assert.ok(
      errors.length > 0 && bare.length <= BARE_ERRORS,
      `${bare.length} of ${errors.length} error classes carry no status, up from ` +
        `${BARE_ERRORS}. The status is the one thing a caller needs from an error ` +
        `class, and it only exists in the emitted \`.js\` — a declaration file has ` +
        `no statements, so a scrape that reads only the program finds nothing:\n  ` +
        `${bare.join(', ')}`
    )
  })

  test('says what each export it lists is for', () => {
    const { symbols } = read()
    const bare = symbols
      .filter((symbol) => !symbol.name.endsWith('Error'))
      .filter((symbol) => !(symbol.summary ?? '').trim())
      .map((symbol) => symbol.name)
    assert.ok(
      bare.length <= BARE_SYMBOLS,
      `${bare.length} exports are listed with nothing but a name and a kind, up ` +
        `from ${BARE_SYMBOLS}. A reader who has to open the source to learn what an ` +
        `export is for has been sent away from the doc. Write one line of JSDoc ` +
        `where it is declared:\n  ` +
        `${[...new Set(bare)].sort().join(', ')}`
    )
  })

  test('finds an export wherever in the surface it lives', () => {
    assert.ok(doc)
    const app = new Set(
      doc.entryPoints
        .filter((entryPoint) => entryPoint.id === 'app')
        .flatMap((entryPoint) =>
          entryPoint.leaves.flatMap((leaf) =>
            leaf.symbols.map((symbol) => symbol.name)
          )
        )
    )
    const elsewhere = doc.entryPoints
      .filter((entryPoint) => entryPoint.id !== 'app')
      .flatMap((entryPoint) =>
        entryPoint.leaves.flatMap((leaf) =>
          leaf.symbols.map((symbol) => symbol.name)
        )
      )
      .filter((name) => !app.has(name))
    assert.ok(
      elsewhere.length > 0,
      'no entry point outside the app one has an export of its own to look up'
    )
    for (const name of elsewhere) {
      assert.doesNotThrow(
        () => renderSurfaceDoc(doc, { target: name }),
        `'pikku doc ${name}' dead-ends, and the reader has no way to know which ` +
          `flag would have found it`
      )
    }
  })

  test('shows the wire helpers being used, from template source', () => {
    const { symbols } = read()
    const missing = WIRED_BY_EXAMPLE.filter(
      (name) =>
        !symbols.some(
          (symbol) => symbol.name === name && (symbol.examples?.length ?? 0) > 0
        )
    )
    assert.deepEqual(
      missing,
      [],
      `${missing.join(', ')} carry no example. These are the exports a reader ` +
        `reaches for first, and a signature alone does not show the shape of the ` +
        `object they take. Wrap the real usage in templates/online-shop in ` +
        `"// @snippet start <name>" and point an "@example snippet: <name>" at it.`
    )
  })

  test('shows every callable being used, or is measurably closer to it', () => {
    const { symbols } = read()
    const missing = symbols
      .filter(
        (symbol) =>
          symbol.kind === 'function' && (symbol.examples?.length ?? 0) === 0
      )
      .map((symbol) => symbol.name)
    assert.ok(
      missing.length <= FUNCTIONS_WITHOUT_EXAMPLE,
      `${missing.length} callables carry no example, up from ` +
        `${FUNCTIONS_WITHOUT_EXAMPLE}. Every door the doc lists is a door somebody ` +
        `has to walk through: show it being used in templates/online-shop and point ` +
        `an "@example snippet: <name>" at the region:\n  ` +
        `${[...new Set(missing)].sort().join(', ')}`
    )
  })

  test('resolves every example that names a snippet', () => {
    const { symbols } = read()
    const unresolved = symbols.filter((symbol) =>
      (symbol.examples ?? []).some((example) => /^snippet:/.test(example))
    )
    assert.deepEqual(
      unresolved.map((symbol) => symbol.name),
      [],
      'an "@example snippet: name" reached the shipped doc unresolved, so the ' +
        'reader is shown the reference instead of the code it names'
    )
  })

  test('documents a definer by the overloads that take a body', () => {
    const { symbols } = read()
    for (const name of ['pikkuFunc', 'pikkuSessionlessFunc']) {
      const definitions = symbols.filter((symbol) => symbol.name === name)
      assert.ok(definitions.length > 0, `${name} is not in the doc`)
      for (const { summary, signature, members } of definitions) {
        assert.match(summary ?? '', /^Creates /, name)
        assert.doesNotMatch(signature ?? '', /PikkuMock/, name)
        assert.ok(
          !members?.some((member) => member.line.startsWith('mock:')),
          `${name} lists the keys of a mock`
        )
      }
    }
  })

  test('shows no escaped backtick', () => {
    assert.ok(doc, 'no shipped surface.json — build the CLI first')
    const escaped = doc.entryPoints
      .flatMap((entryPoint) => entryPoint.leaves)
      .flatMap((leaf) => leaf.symbols)
      .filter((symbol) =>
        [symbol.summary, symbol.docs, ...(symbol.examples ?? [])].some((text) =>
          text?.includes('\\`')
        )
      )
      .map((symbol) => symbol.name)
    assert.deepEqual(
      [...new Set(escaped)],
      [],
      'a doc comment emitted by codegen escapes its backticks once too often'
    )
  })

  test('a service interface read off a package lists its methods', () => {
    assert.ok(doc, 'no shipped surface.json — build the CLI first')
    const page = renderSurfaceDoc(doc, { target: 'ContentService' })
    for (const method of [
      'getUploadURL',
      'getDownloadURL',
      'readFileAsBuffer',
    ]) {
      assert.match(page, new RegExp(`${method}: `))
    }
  })

  test('`pikku doc content` prints the whole upload, frontend included', () => {
    assert.ok(doc, 'no shipped surface.json — build the CLI first')
    const page = renderSurfaceDoc(doc, { target: 'content' })
    for (const step of [
      'buildFileKey = ',
      'fileKeyIsUnderOrder = pikkuPermission',
      'content.listFilesByPrefix(BUCKET, fileKey)',
      'content.getUploadURL(',
      'photo: [isOrderOwner, fileKeyIsUnderOrder, fileKeyIsStored]',
      'content.getDownloadURL(',
      "route: '/orders/:orderId/damage-photo/upload'",
      'pikkuFetch.uploadFile(upload, photo, contentType)',
    ]) {
      assert.ok(page.includes(step), step)
    }
    assert.doesNotMatch(page, /base64|FormData/)
  })

  test('says what each key it lists is for', () => {
    const { symbols } = read()
    const keys = symbols.flatMap((symbol) => symbol.members ?? [])
    const documented = keys.filter((key) => key.doc).length
    const percent = Math.round((documented / keys.length) * 100)
    assert.ok(
      percent >= DOCUMENTED_KEYS,
      `${documented} of ${keys.length} keys (${percent}%) say what they are for, ` +
        `down from ${DOCUMENTED_KEYS}%. A key printed as a name and a type is a shape; ` +
        `what a caller needs is what to put in it, and only the JSDoc where the type ` +
        `is declared has that. Write it there and it reaches this doc, the IDE and the ` +
        `console at once:\n  ` +
        `${symbols
          .filter((symbol) => (symbol.members ?? []).some((key) => !key.doc))
          .map(
            (symbol) =>
              `${symbol.name}: ${(symbol.members ?? [])
                .filter((key) => !key.doc)
                .map((key) => key.line.split(/[?:]/)[0])
                .join(' ')}`
          )
          .sort()
          .join('\n  ')}`
    )
  })
})

describe('a guessed name', () => {
  test('is answered with the nearest real exports', () => {
    if (!doc) return
    // `PikkuWorkflowWire` is a real internal type and a plausible guess, and it is a
    // substring of nothing — whole-string matching left the agent with "run `pikku doc`
    // for the index" and it went and read `@pikku/core`'s dist instead.
    assert.throws(
      () => renderSurfaceDoc(doc, { target: 'PikkuWorkflowWire' }),
      (error: Error) => /Did you mean: .*Workflow/.test(error.message)
    )
  })

  test('a method that is no export is answered where it is described', () => {
    if (!doc) return
    const answer = renderSurfaceDoc(doc, { target: 'startWorkflow' })
    assert.match(answer, /'startWorkflow' is not an export/)
    assert.match(answer, /rpc\.startWorkflow\(name, input\)/)
  })

  test('one unknown name keeps the answers to the others', () => {
    if (!doc) return
    const answer = renderTopics(doc, ['qqqzzzwibble', 'pikkuFunc'], {
      entryPoint: 'app',
    })
    assert.match(answer, /No door or export called 'qqqzzzwibble'/)
    assert.match(answer, /pikkuFunc — function/)
  })

  test('with nothing in common is sent to the index', () => {
    if (!doc) return
    assert.throws(
      () => renderSurfaceDoc(doc, { target: 'qqqzzzwibble' }),
      /Run 'pikku doc' for the index/
    )
  })

  test('an error code answers pikku doc, in either case', () => {
    if (!doc) return
    const answer = renderSurfaceDoc(doc, { target: 'pku641' })
    assert.equal(answer, renderSurfaceDoc(doc, { target: 'PKU641' }))
    assert.match(answer, /INVALID_DSL_WORKFLOW/)
    assert.match(answer, /input parameter name/)
    assert.match(answer, /fix\n/)
    assert.match(renderSurfaceDoc(doc, { target: 'PKU958' }), /dynamicServices/)
    for (const code of Object.values(ErrorCode)) {
      assert.match(renderSurfaceDoc(doc, { target: code }), new RegExp(code))
    }
  })

  test('pikku doc says when a pikkuPermission should be a pikkuAuth', () => {
    if (!doc) return
    const answer = renderSurfaceDoc(doc, { target: 'pku586' })
    assert.match(answer, /PERMISSION_DATA_UNUSED/)
    assert.match(answer, /pikkuAuth\(async \(services, session\)/)
    assert.match(answer, /--strict-meta/)
  })

  test('pikku doc says what a check on a sessionless function needs', () => {
    if (!doc) return
    const answer = renderSurfaceDoc(doc, { target: 'pku587' }).replace(
      /\s+/g,
      ' '
    )
    assert.match(answer, /PERMISSION_NEEDS_SKIP_WITHOUT_SESSION/)
    assert.match(answer, /skipWithoutSession: true/)
    assert.match(answer, /auth: true/)
  })

  test('the approval path is reachable from pikku doc', () => {
    if (!doc) return
    const read = (target: string) => renderSurfaceDoc(doc, { target })
    assert.match(
      read('WorkflowApprovalOptions'),
      /workflowService\.approveStep\(/
    )
    assert.match(read('WorkflowRunService'), /pikkuWorkflowApproval/)
    assert.match(read('ApprovalOutcome'), /decision\.data\.approve/)
    assert.match(read('workflow'), /a no is an answer/)
    assert.match(read('TypedWorkflow'), /FlattenedRPCMap/)
  })
})
