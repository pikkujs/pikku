#!/usr/bin/env node
/**
 * split-src-test: give every package a `src/` (code only) and a `test/` (tests
 * only) directory, with `test/` mirroring the layout of `src/`:
 *
 *   packages/core/src/foo/bar.test.ts  ->  packages/core/test/foo/bar.test.ts
 *
 * The move is meant to be re-run against a newer main (once the open PRs that
 * still add tests under `src/` have merged), so this script, not the resulting
 * diff, is the deliverable. It is idempotent: once nothing under a package's
 * `src/` is a test any more, a second run changes nothing and says so.
 *
 *   node scripts/split-src-test.mjs --dry-run   print the plan, touch nothing
 *   node scripts/split-src-test.mjs             do it (needs a clean tree)
 *
 *   node scripts/split-src-test.mjs --accept-review
 *                                               do it although tests are listed under
 *                                               "NEEDS MANUAL REVIEW" (see below)
 *
 * Tests that locate files from their own directory (import.meta.dirname, __dirname,
 * dirname(fileURLToPath(import.meta.url)), new URL('./x', import.meta.url)) are rewritten
 * where the target can be resolved against the tracked tree: literal joins exactly, and a
 * directory variable that is used opaquely (scanned, joined with a non-literal) is read as
 * "the source directory" and re-pointed at src/. Those heuristic decisions, the loose
 * relative path strings that were re-pointed, and the tests that still use a self-locating
 * idiom the script could not classify (process.cwd(), a bare import.meta.url, ...) are all
 * printed. Unclassified ones make a real run exit 3 without touching anything until
 * --accept-review says they have been looked at.
 *
 * Plain node (>= 18), ESM, no dependencies. Files are moved with `git mv`, so
 * history follows, and every file the script touches is staged (nothing else).
 * Review `git status` and commit afterwards.
 *
 * IN SCOPE
 *   - `*.test.{ts,tsx,mts,cts,js,jsx,mjs,cjs}` and `*.test-d.{ts,tsx}` files
 *     anywhere below `<pkg>/src/` for every `packages/**` directory that has a
 *     package.json directly above that `src/`. The list is found with
 *     `git ls-files`, never hardcoded.
 *   - Helpers that live next to the tests but are not tests (see "helpers"):
 *     moved only if every importer is itself moved, so nothing in src/ (or
 *     anywhere else in the repo) can depend on them. Everything else is left in
 *     src/ and listed in the printed report.
 *   - Every relative specifier in the moved files (import / export ... from /
 *     import() / require() / vi.mock() / mock.module() ..., and path-like string
 *     literals used with __dirname / import.meta.url) is re-pointed so it still
 *     resolves. Files that are NOT moved but import something that did move are
 *     fixed too.
 *   - Everything that refers to the old locations: each package's run-tests.sh
 *     (`find src`), package.json test scripts (`src/*.test.ts`, `bun test src`),
 *     tsconfig files (type-test `files`, the tests tsconfigs' `include` and
 *     `rootDir`, `exclude: ["test"]` where the build tsconfig has no `include`),
 *     a new tsconfig.tests.json for packages whose tests used to be type-checked
 *     by their build tsconfig, bunfig.toml preloads, literal paths in workflows,
 *     scripts, lint/knip configs and docs, and codecov.yml (test dirs are not
 *     product code).
 *   - Exclusions such as `**` + `/*.test.ts` in a tsconfig `exclude` or a
 *     pikku.config.json `ignoreFiles` are location independent and are kept on
 *     purpose: they still keep a stray test in src/ out of dist.
 *
 * DELIBERATELY NOT IN SCOPE (left alone unless they break because of a move)
 *   - tests outside a package's `src/`: e2e/, verifiers/, templates/, recipes/,
 *     scripts/*.test.mjs, packages/inspector-go/testdata/**, and anything else
 *     that is not `<package>/src/**`.
 *   - production code that happens to have a test-ish name; it stays in src/
 *     because something outside the tests imports it (a historical example was
 *     core's test-utils.ts, since moved to `@pikku/test` as runtime-state.ts).
 *   - CHANGELOGs and .changeset files (historical text).
 *
 * helpers (non-test files that sit next to tests)
 *   A code file under `<pkg>/src/` moves with the tests only if (a) its name says
 *   it is test support (a `test`/`tests`/`fixture(s)`/`testing` word in the file
 *   name, e.g. test-utils.ts, stitcher-test-helpers.ts) or it sits in a
 *   fixtures-like directory, and (b) it has at least one importer and every
 *   importer in the whole repo is a moved test or another moved helper (computed
 *   to a fixpoint); or it is a bunfig.toml `preload` target. A fixtures-like
 *   directory (fixtures, __fixtures__, __snapshots__, __mocks__) moves as a
 *   whole, data files included, only if a moved test mentions its name, no
 *   remaining code file of the package mentions it, and all of its code files
 *   qualify as above. Anything else is reported under "left in src/".
 *
 * Known limit: a path built from pieces (`join(__dirname, '..', 'src')`) cannot
 * be seen; the verification run of each package's tests is what catches those.
 */
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'

const posix = path.posix
const args = process.argv.slice(2)
const DRY = args.includes('--dry-run')
const ACCEPT_REVIEW = args.includes('--accept-review')
for (const a of args) {
  if (a !== '--dry-run' && a !== '--accept-review') {
    console.error(
      `unknown option ${a}\nusage: split-src-test.mjs [--dry-run] [--accept-review]`
    )
    process.exit(2)
  }
}

const git = (...a) =>
  execFileSync('git', a, { encoding: 'utf8', maxBuffer: 1 << 29 })
const root = git('rev-parse', '--show-toplevel').trim()
process.chdir(root)

const tracked = git('ls-files', '-z')
  .split('\0')
  .filter((f) => f && existsSync(f) && statSync(f).isFile())
const trackedSet = new Set(tracked)
const trackedDirs = new Set()
for (const f of tracked) {
  let d = posix.dirname(f)
  while (d !== '.' && !trackedDirs.has(d)) {
    trackedDirs.add(d)
    d = posix.dirname(d)
  }
}

// --------------------------------------------------------------------------
// virtual file system: edits are collected, then applied (or just printed)
// --------------------------------------------------------------------------
const original = new Map()
const edited = new Map() // old path -> new text
const getText = (f) => {
  if (edited.has(f)) return edited.get(f)
  if (!original.has(f)) original.set(f, readFileSync(f, 'utf8'))
  return original.get(f)
}
const setText = (f, text) => {
  getText(f)
  if (text === original.get(f)) edited.delete(f)
  else edited.set(f, text)
}
const isCode = (f) => /\.(?:[mc]?[jt]sx?)$/.test(f)
const TEST_RE = /\.(?:test\.(?:[mc]?[jt]sx?)|test-d\.tsx?)$/

// --------------------------------------------------------------------------
// 1. find packages and their tests
// --------------------------------------------------------------------------
const pkgOfSrcFile = (f) => {
  let i = -1
  while ((i = f.indexOf('/src/', i + 1)) !== -1) {
    const pkg = f.slice(0, i)
    if (trackedSet.has(`${pkg}/package.json`))
      return { pkg, rel: f.slice(i + 5) }
  }
  return null
}

const moves = new Map() // old repo-relative path -> new
const reason = new Map() // old path -> 'test' | 'helper' | 'fixtures'
const testPkgs = new Set()
for (const f of tracked) {
  if (!f.startsWith('packages/') || !TEST_RE.test(f)) continue
  if (/(^|\/)(node_modules|testdata)\//.test(f)) continue
  const hit = pkgOfSrcFile(f)
  if (!hit) continue
  moves.set(f, `${hit.pkg}/test/${hit.rel}`)
  reason.set(f, 'test')
  testPkgs.add(hit.pkg)
}

if (moves.size === 0) {
  console.log(
    'Nothing to do: no test files remain under any package src/ (already split).'
  )
  process.exit(0)
}
const pkgs = [...testPkgs].sort()
const pkgOf = (f) => {
  let best = null
  for (const p of pkgs)
    if (f.startsWith(p + '/') && (!best || p.length > best.length)) best = p
  return best
}
const underSrc = (f) => {
  const h = pkgOfSrcFile(f)
  return h && testPkgs.has(h.pkg) ? h : null
}

// --------------------------------------------------------------------------
// 2. import graph + helper detection
// --------------------------------------------------------------------------
const EXTS = [
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.json',
]
const SWAP = {
  '.js': ['.ts', '.tsx'],
  '.jsx': ['.tsx'],
  '.mjs': ['.mts'],
  '.cjs': ['.cts'],
}

/** Resolve the logical path P (repo-relative, normalised) the way a bundler would. */
const resolveP = (P0) => {
  const P = P0.replace(/\/+$/, '')
  if (trackedSet.has(P)) return { kind: 'exact', file: P, P }
  const ext = posix.extname(P)
  for (const s of SWAP[ext] ?? []) {
    const f = P.slice(0, -ext.length) + s
    if (trackedSet.has(f)) return { kind: 'swap', file: f, P }
  }
  for (const e of EXTS)
    if (trackedSet.has(P + e)) return { kind: 'ext', file: P + e, P }
  for (const e of EXTS)
    if (trackedSet.has(`${P}/index${e}`))
      return { kind: 'index', file: `${P}/index${e}`, P }
  if (trackedDirs.has(P)) return { kind: 'dir', P }
  return null
}

const LIT_RE = /(['"`])(\.{1,2}(?:\/[^'"`\n\\]*)?)\1/g
const IMPORT_CTX =
  /(?:\bfrom\s*|\bimport\s*(?:type\s*)?\(?\s*|\b(?:require|mock|doMock|unmock|module|resolve|requireActual|importActual|requireMock|importMock)\s*\(\s*)$/
const PATH_CTX_BEFORE =
  /(?:__dirname|__filename|import\.meta\.(?:dir|dirname|url|path)|\bdirname\([^)]*\)|\b(?:here|HERE|testDir|thisDir|currentDir)\b)[^;]*$/
const PATH_CTX_AFTER =
  /^\s*,\s*(?:import\.meta\.(?:url|dir|dirname)|__dirname|__filename)\b/
/**
 * Offsets ("start:end") of the string literals that are real code, as opposed to text inside
 * another string or template literal (a test writing `import x from './y.js'` into a temp
 * file must keep that text as it is). A small tokenizer: comments, strings, templates with
 * nested `${}` and regex literals; a template with an interpolation yields no token itself.
 */
const codeStrings = (t) => {
  const out = new Set()
  out.ranges = [] // every string and template literal, whole
  const regexAfter = /[(,=:[!&|?{};+\-*%<>~^]$/
  const scan = (i, inInterp) => {
    let depth = 0
    let prev = ''
    while (i < t.length) {
      const c = t[i]
      const n = t[i + 1]
      if (c === '/' && n === '/') {
        const e = t.indexOf('\n', i)
        i = e < 0 ? t.length : e
        continue
      }
      if (c === '/' && n === '*') {
        const e = t.indexOf('*/', i + 2)
        i = e < 0 ? t.length : e + 2
        continue
      }
      if (c === "'" || c === '"') {
        let j = i + 1
        while (j < t.length && t[j] !== c && t[j] !== '\n')
          j += t[j] === '\\' ? 2 : 1
        out.add(`${i}:${j + 1}`)
        out.ranges.push([i, j + 1])
        i = j + 1
        prev = c
        continue
      }
      if (c === '`') {
        let j = i + 1
        let interp = false
        while (j < t.length && t[j] !== '`') {
          if (t[j] === '\\') j += 2
          else if (t[j] === '$' && t[j + 1] === '{') {
            interp = true
            j = scan(j + 2, true)
          } else j++
        }
        if (!interp) out.add(`${i}:${j + 1}`)
        out.ranges.push([i, j + 1])
        i = j + 1
        prev = '`'
        continue
      }
      if (c === '/' && (prev === '' || regexAfter.test(prev))) {
        let j = i + 1
        let cls = false
        while (j < t.length && t[j] !== '\n' && (cls || t[j] !== '/')) {
          if (t[j] === '\\') j++
          else if (t[j] === '[') cls = true
          else if (t[j] === ']') cls = false
          j++
        }
        i = j + 1
        prev = '/'
        continue
      }
      if (c === '{') depth++
      if (c === '}') {
        if (inInterp && depth === 0) return i + 1
        depth--
      }
      if (!/\s/.test(c)) prev = c
      i++
    }
    return i
  }
  scan(0, false)
  return out
}
/** Calls cb(spec, kind) for every relative string literal; kind is 'import' | 'path' | null. */
const eachLiteral = (text, cb) => {
  let out = ''
  let last = 0
  const strings = codeStrings(text)
  LIT_RE.lastIndex = 0
  for (let m; (m = LIT_RE.exec(text));) {
    const spec = m[2]
    if (m[1] === '`' && spec.includes('${')) continue
    if (!strings.has(`${m.index}:${m.index + m[0].length}`)) continue
    const start = m.index + 1
    const before = text.slice(Math.max(0, m.index - 100), m.index)
    let kind = null
    if (IMPORT_CTX.test(before)) kind = 'import'
    else if (
      (spec.includes('/') ? PATH_CTX_BEFORE.test(before) : false) ||
      PATH_CTX_AFTER.test(
        text.slice(m.index + m[0].length, m.index + m[0].length + 40)
      )
    )
      kind = 'path'
    if (!kind && spec.includes('/') && m[1] !== '`') kind = 'loose'
    if (!kind) continue
    const rep = cb(spec, kind)
    if (rep !== undefined && rep !== spec) {
      out += text.slice(last, start) + rep
      last = start + spec.length
    }
  }
  return out + text.slice(last)
}

const codeFiles = tracked.filter(
  (f) => isCode(f) && !/(^|\/)node_modules\//.test(f)
)
const importers = new Map() // target file -> Set(importer)
for (const f of codeFiles) {
  const dir = posix.dirname(f)
  eachLiteral(getText(f), (spec, kind) => {
    if (kind !== 'import') return
    const r = resolveP(posix.join(dir, spec))
    if (r?.file && r.file !== f) {
      if (!importers.has(r.file)) importers.set(r.file, new Set())
      importers.get(r.file).add(f)
    }
  })
}

const TESTISH_NAME = /(?:^|[-.])(?:tests?|fixtures?|testing)(?:[-.]|$)/
const FIXTURE_DIRS = new Set([
  'fixtures',
  '__fixtures__',
  '__snapshots__',
  '__mocks__',
])
const inFixtureDir = (f) =>
  posix
    .dirname(f)
    .split('/')
    .some((s) => FIXTURE_DIRS.has(s))
const isHelperName = (f) =>
  TESTISH_NAME.test(posix.basename(f)) || inFixtureDir(f)

const preloads = new Set() // bunfig.toml preload targets: no importer, referenced by the runner config
for (const pkg of pkgs) {
  const b = `${pkg}/bunfig.toml`
  if (!trackedSet.has(b)) continue
  const m = getText(b).match(/preload\s*=\s*\[([^\]]*)\]/)
  for (const s of m?.[1].match(/"([^"]+)"|'([^']+)'/g) ?? []) {
    const f = posix.join(pkg, s.slice(1, -1))
    if (trackedSet.has(f) && underSrc(f) && !moves.has(f)) preloads.add(f)
  }
}

const testFiles = [...moves.keys()]
const testText = new Map(testFiles.map((t) => [t, getText(t)]))
const fixtureDirsAll = new Set()
for (const f of tracked) {
  if (!underSrc(f) || moves.has(f)) continue
  const segs = posix.dirname(f).split('/')
  const i = segs.findIndex((s) => FIXTURE_DIRS.has(s))
  if (i >= 0) fixtureDirsAll.add(segs.slice(0, i + 1).join('/'))
}

// helpers + fixture directories, iterated until stable (a rejected fixture directory
// puts its code files back in the "stays" pile, which can reject their imports)
const blacklist = new Set()
let candidates
const dirMap = new Map() // old dir -> new dir
const leftFixtureDirs = []
for (let stable = false; !stable;) {
  stable = true
  candidates = new Set(
    codeFiles.filter(
      (f) =>
        !moves.has(f) &&
        underSrc(f) &&
        !TEST_RE.test(f) &&
        isHelperName(f) &&
        !blacklist.has(f)
    )
  )
  for (let changed = true; changed;) {
    changed = false
    const mv = new Set([...testFiles, ...candidates])
    for (const c of [...candidates]) {
      const imps = importers.get(c)
      if (!(
        preloads.has(c) ||
        (imps && imps.size > 0 && [...imps].every((i) => mv.has(i)))
      )) {
        candidates.delete(c)
        changed = true
      }
    }
  }
  dirMap.clear()
  leftFixtureDirs.length = 0
  for (const d of [...fixtureDirsAll].sort()) {
    const h = underSrc(d + '/x')
    const name = posix.basename(d)
    const files = tracked.filter((f) => f.startsWith(d + '/') && !moves.has(f))
    const used = [...testText.keys(), ...candidates].some(
      (t) => t.startsWith(posix.dirname(d) + '/') && getText(t).includes(name)
    )
    const codeInDir = files.filter((f) => isCode(f) && !TEST_RE.test(f))
    const codeOk = codeInDir.every(
      (f) => candidates.has(f) || !importers.get(f)?.size
    )
    const mentioned = codeFiles.some(
      (f) =>
        pkgOfSrcFile(f)?.pkg === h.pkg &&
        !f.startsWith(d + '/') &&
        !moves.has(f) &&
        !candidates.has(f) &&
        getText(f).includes(name + '/')
    )
    if (used && codeOk && !mentioned)
      dirMap.set(d, `${h.pkg}/test/${d.slice(h.pkg.length + 5)}`)
    else {
      leftFixtureDirs.push({
        file: d + '/',
        why: !used
          ? 'no moved test mentions it'
          : !codeOk
            ? 'a code file in it is also used by non-test code'
            : 'non-test code mentions it',
      })
      for (const f of codeInDir) {
        if (candidates.has(f) && !blacklist.has(f)) {
          blacklist.add(f)
          stable = false
        }
      }
    }
  }
}
const leftHelpers = []
for (const f of codeFiles) {
  if (
    moves.has(f) ||
    !underSrc(f) ||
    TEST_RE.test(f) ||
    !isHelperName(f) ||
    candidates.has(f)
  )
    continue
  if (inFixtureDir(f) && [...dirMap.keys()].some((d) => f.startsWith(d + '/')))
    continue
  const imps = [...(importers.get(f) ?? [])].filter(
    (i) => !moves.has(i) && !candidates.has(i)
  )
  leftHelpers.push({
    file: f,
    why: imps.length
      ? `imported by ${imps.slice(0, 2).join(', ')}`
      : 'not a provably test-only file',
  })
}
for (const c of candidates) {
  const h = underSrc(c)
  moves.set(c, `${h.pkg}/test/${h.rel}`)
  reason.set(c, 'helper')
}
for (const d of dirMap.keys()) {
  for (const f of tracked) {
    if (f.startsWith(d + '/') && !moves.has(f)) {
      const h = underSrc(f)
      moves.set(f, `${h.pkg}/test/${h.rel}`)
      reason.set(f, 'fixtures')
    }
  }
}

for (const [o, n] of moves) {
  if (trackedSet.has(n)) {
    console.error(`refusing to move ${o}: ${n} already exists`)
    process.exit(1)
  }
}
{
  const seen = new Map()
  for (const [o, n] of moves) {
    if (seen.has(n)) {
      console.error(`two files would land on ${n}: ${seen.get(n)} and ${o}`)
      process.exit(1)
    }
    seen.set(n, o)
  }
}
const mapFile = (f) => moves.get(f) ?? f
const mapDir = (d) => {
  for (const [o, n] of dirMap)
    if (d === o || d.startsWith(o + '/')) return n + d.slice(o.length)
  return d
}

// --------------------------------------------------------------------------
// 3. rewrite relative paths
// --------------------------------------------------------------------------
const newSpecFor = (spec, res, P, fromNewDir) => {
  let newP
  if (!res) {
    // unresolved (a gitignored generated file, say): keep pointing at the same place,
    // unless the mirrored location in test/ exists (a helper moved by an earlier run)
    const h = pkgOfSrcFile(P + '/x')
    newP = P
    if (
      h &&
      testPkgs.has(h.pkg) &&
      resolveP(`${h.pkg}/test/${P.slice(h.pkg.length + 5)}`)
    )
      newP = `${h.pkg}/test/${P.slice(h.pkg.length + 5)}`
  } else if (res.kind === 'exact') newP = mapFile(res.file)
  else if (res.kind === 'swap') {
    const m = mapFile(res.file)
    newP = m.slice(0, m.length - posix.extname(m).length) + posix.extname(P)
  } else if (res.kind === 'ext') {
    const m = mapFile(res.file)
    newP = m.slice(0, m.length - (res.file.length - P.length))
  } else if (res.kind === 'index') newP = posix.dirname(mapFile(res.file))
  else newP = mapDir(P)
  let rel = posix.relative(fromNewDir, newP) || '.'
  if (!rel.startsWith('.')) rel = './' + rel
  if (spec.endsWith('/') && !rel.endsWith('/')) rel += '/'
  return rel
}
const targetMoved = (res) =>
  res &&
  ((res.file && moves.has(res.file)) ||
    (res.kind === 'dir' && mapDir(res.P) !== res.P))

// A test that locates files from its own directory (import.meta.dirname, __dirname,
// dirname(fileURLToPath(import.meta.url))) either reads things that moved along with it
// (fixtures: the path is relative to the new directory) or scans the code it tests (the path
// must keep pointing at the old src/ directory). Literal joins are resolved against the
// tracked tree and rewritten exactly. A directory variable that is also used opaquely (passed
// on, joined with a non-literal, scanned) is taken to mean the source directory and is
// re-pointed at src/; its literal joins are then rewritten relative to that directory. Every
// such decision is listed in the report so that it can be reviewed.
const MARK = '\u0000P:'
const BASE_SRC = String.raw`(?:path\.)?(?:import\.meta\.(?:dirname|dir)|__dirname|dirname\((?:path\.)?(?:fileURLToPath)\(import\.meta\.url\)\))`
const STR_LIT = String.raw`(?:'[^'\n\\]*'|"[^"\n\\]*")`
const rewriteDirUses = (text, oldDir, newDir, note) => {
  const declRe = new RegExp(
    String.raw`^([ \t]*)(?:const|let|var)\s+(\w+)\s*=\s*(${BASE_SRC})[ \t]*;?[ \t]*$`,
    'gm'
  )
  const vars = new Map()
  for (const m of text.matchAll(declRe)) {
    const rhsStart = m.index + m[0].indexOf(m[3], m[0].indexOf('='))
    vars.set(m[2], { rhsStart, rhsEnd: rhsStart + m[3].length, base: m[3] })
  }
  const alt = [
    BASE_SRC,
    ...[...vars.keys()].map((n) => String.raw`\b${n}\b`),
  ].join('|')
  const joinRe = new RegExp(
    String.raw`\b((?:path\.)?(?:join|resolve))\(\s*(${alt})((?:\s*,\s*${STR_LIT})+)\s*\)`,
    'g'
  )
  const joins = [...text.matchAll(joinRe)].map((m) => ({
    start: m.index,
    end: m.index + m[0].length,
    fn: m[1],
    base: m[2],
    lits: [...m[3].matchAll(/'([^'\n\\]*)'|"([^"\n\\]*)"/g)].map(
      (l) => l[1] ?? l[2]
    ),
  }))
  const inside = (i) =>
    joins.some((j) => i >= j.start && i < j.end) ||
    [...vars.values()].some((v) => i >= v.rhsStart && i < v.rhsEnd)
  // opaque uses: a variable mentioned outside a literal join, or a bare expression outside one
  const srcified = new Set()
  for (const name of vars.keys()) {
    const all = [...text.matchAll(new RegExp(String.raw`\b${name}\b`, 'g'))]
      .length
    const viaJoin = joins.filter((j) => j.base === name).length
    if (all - 1 - viaJoin > 0) srcified.add(name)
  }
  const edits = []
  const rel = posix.relative(newDir, oldDir)
  const srcExpr = (expr) => `resolvePathForSrc(${expr}, '${MARK}${rel}')`
  for (const name of srcified) {
    const v = vars.get(name)
    edits.push({ start: v.rhsStart, end: v.rhsEnd, repl: srcExpr(v.base) })
  }
  const notCode = (m) => {
    // inside a regex literal or a string on the same line (`/(Buffer|__dirname)/`, `'__dirname'`)
    const ls = text.lastIndexOf('\n', m.index) + 1
    const line = text.slice(
      ls,
      !text.includes('\n', m.index) ? text.length : text.indexOf('\n', m.index)
    )
    const col = m.index - ls
    return (
      /^[\s]*(\/\/|\*)/.test(line) ||
      /['"`/|]/.test(line[col - 1] ?? '') ||
      new RegExp(
        String.raw`/[^/\n]*${m[0].slice(0, 8).replace(/\W/g, '.')}[^/\n]*/`
      ).test(line)
    )
  }
  const ranges = codeStrings(text).ranges
  const inText = (i) => ranges.some(([a, b]) => i > a && i < b)
  const inlineOpaque = [...text.matchAll(new RegExp(BASE_SRC, 'g'))].filter(
    (m) => !inside(m.index) && !inText(m.index) && !notCode(m)
  )
  for (const m of inlineOpaque)
    edits.push({
      start: m.index,
      end: m.index + m[0].length,
      repl: srcExpr(m[0]),
    })
  for (const j of joins) {
    const fromDir = srcified.has(j.base) ? oldDir : newDir
    const P = posix.join(oldDir, ...j.lits)
    const res = resolveP(P)
    if (!res) continue
    let r = newSpecFor(P, res, P, fromDir)
    if (r.startsWith('./')) r = r.slice(2)
    edits.push({
      start: j.start,
      end: j.end,
      repl: `${j.fn}(${j.base}, '${MARK}${r || '.'}')`,
    })
  }
  if (!edits.length) return text
  if (srcified.size || inlineOpaque.length)
    note(
      `${[...srcified, ...(inlineOpaque.length ? ['(inline)'] : [])].join(', ')} read as the source directory`
    )
  let out = text
  for (const e of edits.sort((a, b) => b.start - a.start))
    out = out.slice(0, e.start) + e.repl + out.slice(e.end)
  if (srcified.size || inlineOpaque.length) {
    const imp = "import { resolve as resolvePathForSrc } from 'node:path'\n"
    const at = out.search(/^import /m)
    out = at < 0 ? imp + out : out.slice(0, at) + imp + out.slice(at)
  }
  return out
}
// new URL(`./${name}`, import.meta.url): a template whose fixed prefix names a directory
const rewriteTemplateUrls = (text, oldDir, newDir) =>
  text.replace(
    /(new URL\(\s*`)(\.{1,2}(?:\/[^`$\n]*)?\/)(\$\{[^`\n]*`\s*,\s*import\.meta\.url)/g,
    (all, head, prefix, tail) => {
      const P = posix.join(oldDir, prefix).replace(/\/+$/, '')
      if (!trackedDirs.has(P)) return all
      const rel = posix.relative(newDir, mapDir(P)) || '.'
      return `${head}${rel}/${tail}`
    }
  )
// what is left of the self-locating idioms once the cases above are handled
const RESIDUAL_RE = new RegExp(
  String.raw`import\.meta\.(?:dirname|dir|url|path)|__dirname|__filename|process\.cwd\(\)`,
  'g'
)
const residualDirUses = (text) => {
  const t = text
    .replace(new RegExp(BASE_SRC, 'g'), '')
    .replace(/,\s*import\.meta\.url\s*\)/g, ')')
  const lines = t.split('\n')
  const hits = []
  lines.forEach((l, i) => {
    if (/^\s*(\/\/|\*|\/\*)/.test(l)) return
    if (RESIDUAL_RE.test(l)) hits.push(i + 1)
    RESIDUAL_RE.lastIndex = 0
  })
  return hits
}

const exportKeyCache = new Map()
const exportKeys = (file) => {
  const pkg = pkgOfSrcFile(file)?.pkg
  if (!pkg) return new Set()
  if (!exportKeyCache.has(pkg)) {
    let keys = []
    try {
      const e = JSON.parse(getText(`${pkg}/package.json`)).exports
      keys = e && typeof e === 'object' ? Object.keys(e) : []
    } catch {}
    exportKeyCache.set(pkg, new Set(keys))
  }
  return exportKeyCache.get(pkg)
}
let rewrittenSpecs = 0
const rewrittenFiles = new Set()
const dirNotes = [] // own-directory decisions the script took on its own
const looseNotes = [] // relative path strings outside import position that were re-pointed
const reviewNotes = [] // self-locating idioms the script could not classify
for (const f of codeFiles) {
  const isMoved = moves.has(f)
  const text = getText(f)
  if (!isMoved && !text.includes('./')) continue
  const oldDir = posix.dirname(f)
  const newDir = posix.dirname(mapFile(f))
  const prepared = isMoved
    ? rewriteTemplateUrls(
        rewriteDirUses(text, oldDir, newDir, (n) =>
          dirNotes.push(`${f}: ${n}`)
        ),
        oldDir,
        newDir
      )
    : text
  const out = eachLiteral(prepared, (spec, kind) => {
    const P = posix.join(oldDir, spec)
    const res = resolveP(P)
    if (isMoved) {
      if (kind !== 'import' && !res) return
      if (
        kind !== 'import' &&
        /^\.\/[^/]/.test(spec) &&
        exportKeys(f).has(spec)
      )
        return // a package.json "exports" subpath, not a file path
      // too generic to be a path: '../' or './' as a loose string, or a directory name
      if (
        kind === 'loose' &&
        (/^(\.{1,2}\/?)+$/.test(spec) ||
          spec.endsWith('/') ||
          res.kind === 'dir')
      )
        return
      const n = newSpecFor(spec, res, P, newDir)
      if (n !== spec) {
        rewrittenSpecs++
        if (kind === 'loose') looseNotes.push(`${f}: '${spec}' -> '${n}'`)
      }
      return n
    }
    if (kind === 'loose') return
    if (!targetMoved(res)) return
    rewrittenSpecs++
    return newSpecFor(spec, res, P, newDir)
  })
  const final = out.split(MARK).join('')
  if (isMoved) {
    const hits = residualDirUses(final)
    if (hits.length)
      reviewNotes.push(
        `${f}: line${hits.length > 1 ? 's' : ''} ${hits.slice(0, 6).join(', ')}`
      )
  }
  if (final !== text) {
    setText(f, final)
    rewrittenFiles.add(f)
  }
}

// --------------------------------------------------------------------------
// 4. other references to the old locations
// --------------------------------------------------------------------------
const configTouched = new Set()
const touch = (f, text) => {
  setText(f, text)
  if (edited.has(f)) configTouched.add(f)
}
const SKIP_TEXT =
  /(^|\/)(node_modules|\.changeset|benchmarks)\/|(^|\/)CHANGELOG[^/]*$|(^|\/)bun\.lock$|\.(png|jpe?g|gif|ico|woff2?|ttf|pdf|zip|gz|wasm|node|lockb|mp4|webm)$/
const textFiles = tracked.filter((f) => !SKIP_TEXT.test(f) && !moves.has(f))

// 4a. literal old paths: repo-relative anywhere; package-relative inside the package
//     (or on a line that names the package)
const oldPkgRel = new Map() // pkg -> Map(old pkg-rel -> new pkg-rel)
for (const [o, n] of moves) {
  const p = pkgOfSrcFile(o).pkg
  if (!oldPkgRel.has(p)) oldPkgRel.set(p, new Map())
  oldPkgRel.get(p).set(o.slice(p.length + 1), n.slice(p.length + 1))
}
const TOKEN_RE = /(?<![\w@./-])(?:\.\/)?[\w@.-]+(?:\/[\w@.-]+)+/g
const COMMENT_LINE = /^\s*(\/\/|\*|\/\*|#)/
for (const f of tracked.filter((f) => !SKIP_TEXT.test(f))) {
  // a moved file's own text is test data as much as prose: only its comments are rewritten
  const onlyComments = moves.has(f)
  const text = getText(f)
  if (!text.includes('src/')) continue
  const own = pkgOf(f)
  const lines = text.split('\n')
  let changed = false
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li]
    if (!line.includes('src/') || (onlyComments && !COMMENT_LINE.test(line)))
      continue
    const nl = line.replace(TOKEN_RE, (tok) => {
      const lead = tok.startsWith('./') ? './' : ''
      const bare = lead ? tok.slice(2) : tok
      if (moves.has(bare)) return lead + moves.get(bare)
      if (bare.startsWith('src/')) {
        for (const p of own ? [own] : pkgs.filter((p) => line.includes(p))) {
          const n = oldPkgRel.get(p)?.get(bare)
          if (n) return lead + n
        }
      }
      return tok
    })
    if (nl !== line) {
      lines[li] = nl
      changed = true
    }
  }
  if (changed) touch(f, lines.join('\n'))
}

// 4b. globs and runner invocations
const isConfigFile = (f) =>
  /\.(json|jsonc|sh|toml|ya?ml)$/.test(f) || /(^|\/)\.[a-z]*ignore$/.test(f)
for (const pkg of pkgs) {
  for (const f of textFiles.filter(
    (f) => pkgOf(f) === pkg && isConfigFile(f)
  )) {
    const o = getText(f)
    let t = o.replace(
      /(?<![\w./-])src\/(\*\*\/)?\*\.test\./g,
      (_, g = '') => `test/${g}*.test.`
    )
    if (/(^|\/)run-tests\.sh$/.test(f))
      t = t.replace(/\bfind src /g, 'find test ')
    if (/(^|\/)package\.json$/.test(f)) {
      t = t
        .split('\n')
        .map((l) =>
          /^\s*"(?:pre)?test[^"]*"\s*:/.test(l) &&
          /\b(bun test|--test|run-tests)/.test(l)
            ? l.replace(/(\s)src(?=\s|\\?"|$)/g, '$1./test')
            : l
        )
        .join('\n')
    }
    if (t !== o) touch(f, t)
  }
}
for (const f of textFiles.filter(
  (f) => isConfigFile(f) || /\.(mjs|md)$/.test(f)
)) {
  const o = getText(f)
  let t = o
  for (const pkg of pkgs) {
    if (t.includes(pkg + '/src/')) {
      t = t
        .split(`${pkg}/src/**/*.test`)
        .join(`${pkg}/test/**/*.test`)
        .split(`${pkg}/src/*.test`)
        .join(`${pkg}/test/*.test`)
    }
  }
  if (t !== o) touch(f, t)
}

// 4c. tsconfig details and the package.json hook for a new tests tsconfig
const stripJsonc = (s) => {
  let out = ''
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (c === '"') {
      let j = i + 1
      while (s[j] !== '"') j += s[j] === '\\' ? 2 : 1
      out += s.slice(i, j + 1)
      i = j
    } else if (c === '/' && s[i + 1] === '/') {
      while (i < s.length && s[i] !== '\n') i++
      out += '\n'
    } else if (c === '/' && s[i + 1] === '*') {
      i = s.indexOf('*/', i + 2) + 1
    } else out += c
  }
  return out.replace(/,(\s*[}\]])/g, '$1')
}
const parseJsonc = (s) => JSON.parse(stripJsonc(s))
const setJsonArray = (text, key, arr) => {
  const re = new RegExp(`("${key}"\\s*:\\s*)\\[([^\\]]*)\\]`)
  const m = text.match(re)
  if (!m) return null
  let body
  if (m[2].includes('\n')) {
    const indent = (m[2].match(/\n([ \t]*)\S/) ?? [, '    '])[1]
    const close = (m[2].match(/\n([ \t]*)$/) ?? [, ''])[1]
    body =
      '\n' +
      arr.map((e) => `${indent}${JSON.stringify(e)}`).join(',\n') +
      '\n' +
      close
  } else body = arr.map((e) => JSON.stringify(e)).join(', ')
  return text.replace(re, () => `${m[1]}[${body}]`)
}
const setRootDir = (text, dir) => {
  if (/"rootDir"\s*:/.test(text))
    return text.replace(/("rootDir"\s*:\s*)"[^"]*"/, `$1${JSON.stringify(dir)}`)
  const m = text.match(/("compilerOptions"\s*:\s*\{)(\s*)/)
  if (!m)
    return text.replace(
      /\{(\s*)/,
      (_, ws) =>
        `{${ws}"compilerOptions": { "rootDir": ${JSON.stringify(dir)} },${ws}`
    )
  const sep = m[2].includes('\n') ? m[2] : ' '
  return text.replace(
    m[0],
    `${m[1]}${m[2]}"rootDir": ${JSON.stringify(dir)},${sep}`
  )
}
const created = []
const notes = []
for (const pkg of pkgs) {
  const cfgs = tracked.filter(
    (f) =>
      f.startsWith(pkg + '/tsconfig') &&
      f.endsWith('.json') &&
      !f.slice(pkg.length + 1).includes('/')
  )
  let testsChecked = false
  let mainCfg = null
  let hasTestsCfg = false
  for (const f of cfgs) {
    const text = getText(f)
    let c
    try {
      c = parseJsonc(text)
    } catch {
      notes.push(`${f}: could not parse, review by hand`)
      continue
    }
    const inc = c.include ?? []
    const exc = c.exclude ?? []
    if ((c.files ?? []).some((x) => x.startsWith('test/'))) {
      // a type-test config: its files are now outside the rootDir it inherits
      touch(f, setRootDir(text, '.'))
    } else if (
      c.compilerOptions?.noEmit === true &&
      inc.some((x) => x.startsWith('src/'))
    ) {
      hasTestsCfg = true
      const next = [
        ...new Set([
          ...inc,
          ...inc
            .filter((x) => x.startsWith('src/'))
            .map((x) => 'test/' + x.slice(4)),
        ]),
      ]
      touch(f, setRootDir(setJsonArray(text, 'include', next) ?? text, '.'))
    } else if (f === `${pkg}/tsconfig.json`) {
      mainCfg = { f, c }
      testsChecked = !exc.some((x) => /\.test|test-d/.test(x))
      let t = text
      // an exclude entry for a moved helper (the bun preload) now names test/, which no include reaches
      let next = exc.filter((x) => !/^(\.\/)?test\//.test(x))
      if (!c.include && !c.files) next = [...new Set([...next, 'test'])]
      if (next.length !== exc.length || next.some((x, i) => x !== exc[i])) {
        t = setJsonArray(t, 'exclude', next) ?? t
        if (t === text) notes.push(`${f}: add "test" to exclude by hand`)
      }
      touch(f, t)
    }
  }
  // tests were type-checked by the build tsconfig: keep checking them, without emitting
  if (
    mainCfg &&
    testsChecked &&
    !hasTestsCfg &&
    mainCfg.c.compilerOptions?.noEmit !== true
  ) {
    const inc = mainCfg.c.include ?? ['src/**/*']
    const out = {
      extends: './tsconfig.json',
      compilerOptions: {
        noEmit: true,
        rootDir: '.',
        composite: false,
        declaration: false,
        declarationMap: false,
      },
      include: [
        ...new Set([
          ...inc,
          ...inc
            .filter((x) => x.startsWith('src/'))
            .map((x) => 'test/' + x.slice(4)),
        ]),
      ],
    }
    const nf = `${pkg}/tsconfig.tests.json`
    if (!trackedSet.has(nf)) {
      created.push([nf, JSON.stringify(out, null, 2) + '\n'])
      const pj = `${pkg}/package.json`
      let t = getText(pj)
      if (/^\s*"tsc"\s*:/m.test(t))
        t = t.replace(
          /^(\s*"tsc"\s*:\s*"[^"\n]*?)"/m,
          '$1 && tsc -p tsconfig.tests.json"'
        )
      else if (/^\s*"test"\s*:\s*"[^"\n]*tsc --noEmit/m.test(t))
        t = t.replace(
          /(^\s*"test"\s*:\s*"[^"\n]*?)tsc --noEmit/m,
          '$1tsc --noEmit && tsc -p tsconfig.tests.json'
        )
      else
        t = t.replace(
          /("scripts"\s*:\s*\{\n)(\s*)/,
          '$1$2"tsc:tests": "tsc -p tsconfig.tests.json",\n$2'
        )
      touch(pj, t)
    }
  }
}

// 4d. coverage: helpers under test/ are not product code
if (trackedSet.has('codecov.yml')) {
  const t = getText('codecov.yml')
  if (!t.includes("'packages/**/test/**'")) {
    touch(
      'codecov.yml',
      t.replace(
        /^ignore:\n/m,
        "ignore:\n  # Tests (and their helpers) live in each package's test/ directory.\n  - 'packages/**/test/**'\n"
      )
    )
  }
}

// --------------------------------------------------------------------------
// 5. report / apply
// --------------------------------------------------------------------------
const perPkg = new Map()
for (const o of moves.keys()) {
  const p = pkgOfSrcFile(o).pkg
  const e = perPkg.get(p) ?? { test: 0, helper: 0, fixtures: 0 }
  e[reason.get(o)]++
  perPkg.set(p, e)
}
console.log(`${DRY ? 'DRY RUN: ' : ''}split-src-test plan`)
console.log(`\nMoves (${moves.size} files in ${perPkg.size} packages):`)
for (const [p, e] of [...perPkg].sort())
  console.log(
    `  ${p}: ${e.test} tests` +
      (e.helper ? `, ${e.helper} helpers` : '') +
      (e.fixtures ? `, ${e.fixtures} fixture files` : '')
  )
const extra = [...moves].filter(([o]) => reason.get(o) !== 'test')
if (extra.length) {
  console.log('\nNon-test files moving along with the tests:')
  for (const [o, n] of extra) console.log(`  ${o} -> ${n}`)
}
if (DRY) {
  console.log('\nPlanned git mv:')
  for (const [o, n] of moves) console.log(`  ${o} -> ${n}`)
}
console.log(
  `\nRewrote ${rewrittenSpecs} relative path(s) in ${rewrittenFiles.size} file(s).`
)
console.log(`Updated ${configTouched.size} config/script/doc file(s):`)
for (const f of [...configTouched].sort()) console.log(`  ${f}`)
if (created.length) {
  console.log('Created:')
  for (const [f] of created) console.log(`  ${f}`)
}
for (const n of notes) console.log(`NOTE ${n}`)
console.log(
  '\nLeft in src/ (test-ish names, still used by non-test code or not provably test-only):'
)
const left = [...leftHelpers, ...leftFixtureDirs].sort((a, b) =>
  a.file.localeCompare(b.file)
)
if (!left.length) console.log('  (none)')
for (const l of left) console.log(`  ${l.file}  [${l.why}]`)

const printList = (title, items) => {
  console.log(`\n${title} (${items.length}):`)
  for (const i of items) console.log(`  ${i}`)
}
printList(
  'Own-directory paths re-pointed at src/ by heuristic (a directory variable used opaquely)',
  dirNotes
)
printList(
  'Relative path strings outside import position that resolve to a file and were re-pointed (check they are paths, not test data)',
  looseNotes
)
printList(
  'NEEDS MANUAL REVIEW: moved tests still locating files from their own directory or cwd',
  reviewNotes
)

if (DRY) {
  console.log('\nDry run: nothing was changed.')
  process.exit(0)
}
if (reviewNotes.length && !ACCEPT_REVIEW) {
  console.error(
    '\nrefusing to run: the files listed under NEEDS MANUAL REVIEW cannot be classified automatically. Re-run with --accept-review once they have been looked at (nothing was changed).'
  )
  process.exit(3)
}

if (git('status', '--porcelain', '--untracked-files=no').trim()) {
  console.error(
    '\nrefusing to run: the working tree has uncommitted changes to tracked files. Commit them first (or use --dry-run).'
  )
  process.exit(1)
}
for (const [o, n] of moves) {
  mkdirSync(posix.dirname(n), { recursive: true })
  git('mv', o, n)
}
for (const [f, text] of edited) writeFileSync(mapFile(f), text)
for (const [f, text] of created) writeFileSync(f, text)
const toAdd = [
  ...new Set([...edited.keys()].map(mapFile).concat(created.map(([f]) => f))),
]
for (let i = 0; i < toAdd.length; i += 200)
  git('add', '--', ...toAdd.slice(i, i + 200))
console.log(
  `\nDone: ${moves.size} files moved with git mv, ${edited.size} files rewritten, all staged. Review with git status, then commit.`
)
