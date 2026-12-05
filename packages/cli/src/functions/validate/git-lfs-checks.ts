import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { open, readFile, stat } from 'node:fs/promises'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { envWithoutInheritedRepo } from '../../utils/git.js'
import {
  LFS_EXTENSIONS,
  lfsAttributesLine,
  lfsGitattributesLines,
} from '../../utils/lfs-file-types.js'
import { loadProject } from './oxlint-checks.js'
import { applyRuleSeverity, type RuleLevel } from './rule-severity.js'
import type { ValidateFinding as Finding } from './virtual-user-checks.js'

const POINTER_PREFIX = 'version https://git-lfs.github.com/spec/v1'
/** The LFS specification caps a pointer file below this many bytes. */
const POINTER_LIMIT = 1024
const NAMED_FILES = 10

const run = (
  cwd: string,
  args: string[],
  input?: string
): Promise<{ code: number; stdout: Buffer }> =>
  new Promise((done) => {
    const child = spawn('git', args, {
      cwd,
      // A partial clone would otherwise download each missing object to answer.
      env: {
        ...envWithoutInheritedRepo(),
        GIT_NO_LAZY_FETCH: '1',
        GIT_TERMINAL_PROMPT: '0',
      },
    })
    const out: Buffer[] = []
    child.stdout.on('data', (chunk: Buffer) => out.push(chunk))
    child.stderr.resume()
    child.stdin.on('error', () => {})
    child.on('error', () => done({ code: 127, stdout: Buffer.alloc(0) }))
    child.on('close', (code) =>
      done({ code: code ?? 1, stdout: Buffer.concat(out) })
    )
    child.stdin.end(input)
  })

const read = async (
  cwd: string,
  args: string[],
  input?: string
): Promise<Buffer> => {
  const result = await run(cwd, args, input)
  if (result.code !== 0) {
    throw new Error(`git ${args.join(' ')} failed in ${cwd} (${result.code})`)
  }
  return result.stdout
}

const nulList = (output: Buffer): string[] =>
  output.toString('utf8').split('\0').filter(Boolean)

export const isGitWorkTree = async (dir: string): Promise<boolean> => {
  const result = await run(dir, ['rev-parse', '--is-inside-work-tree'])
  return result.code === 0 && result.stdout.toString('utf8').trim() === 'true'
}

/** The `filter` attribute git resolves for each path, existing or not. */
const filtersOf = async (
  dir: string,
  paths: string[]
): Promise<Map<string, string>> => {
  const filters = new Map<string, string>()
  if (!paths.length) return filters
  const fields = (
    await read(
      dir,
      ['check-attr', '-z', '--stdin', 'filter'],
      paths.join('\0') + '\0'
    )
  )
    .toString('utf8')
    .split('\0')
  for (let i = 0; i + 2 < fields.length; i += 3) {
    filters.set(fields[i]!, fields[i + 2]!)
  }
  return filters
}

const isPointer = (content: Buffer): boolean =>
  content.subarray(0, POINTER_PREFIX.length).toString('utf8') === POINTER_PREFIX

const isPointerFile = async (path: string): Promise<boolean> => {
  const info = await stat(path).catch(() => undefined)
  if (!info?.isFile() || info.size >= POINTER_LIMIT) return false
  const handle = await open(path, 'r')
  try {
    const head = Buffer.alloc(POINTER_PREFIX.length)
    await handle.read(head, 0, head.length, 0)
    return isPointer(head)
  } finally {
    await handle.close()
  }
}

type IndexEntry = { path: string; sha: string }

/** The size of each object this clone holds; one it lacks has no entry. */
const sizesOf = async (
  dir: string,
  shas: string[]
): Promise<Map<string, number>> => {
  const output = await read(
    dir,
    ['cat-file', '--batch-check=%(objectname) %(objectsize)'],
    shas.join('\n') + '\n'
  )
  const sizes = new Map<string, number>()
  for (const line of output.toString('utf8').split('\n')) {
    const [sha, size] = line.split(' ')
    if (sha && size && size !== 'missing') sizes.set(sha, Number(size))
  }
  return sizes
}

/** The objects among `shas` that are LFS pointers, read through one process. */
const pointersAmong = async (
  dir: string,
  shas: string[]
): Promise<Set<string>> => {
  const pointers = new Set<string>()
  if (!shas.length) return pointers
  const output = await read(
    dir,
    ['cat-file', '--batch'],
    shas.join('\n') + '\n'
  )
  // Each answer is `<sha> <type> <size>\n<content>\n`.
  let offset = 0
  while (offset < output.length) {
    const end = output.indexOf('\n', offset)
    if (end < 0) break
    const [sha, , size] = output
      .subarray(offset, end)
      .toString('utf8')
      .split(' ')
    if (size === undefined) {
      offset = end + 1
      continue
    }
    const content = output.subarray(end + 1, end + 1 + Number(size))
    if (isPointer(content)) pointers.add(sha!)
    offset = end + 2 + Number(size)
  }
  return pointers
}

/** The paths whose committed content is the file itself and not an LFS pointer. */
const rawBlobs = async (
  dir: string,
  entries: IndexEntry[]
): Promise<string[]> => {
  if (!entries.length) return []
  const sizes = await sizesOf(dir, [...new Set(entries.map((e) => e.sha))])
  const small = [...sizes]
    .filter(([, size]) => size > 0 && size < POINTER_LIMIT)
    .map(([sha]) => sha)
  const pointers = await pointersAmong(dir, small)
  return entries
    .filter((entry) => {
      const size = sizes.get(entry.sha)
      // LFS stores an empty file as an empty blob.
      return !!size && !pointers.has(entry.sha)
    })
    .map((entry) => entry.path)
}

const named = (paths: string[]): string => {
  const shown = paths.slice(0, NAMED_FILES).join(', ')
  const rest = paths.length - NAMED_FILES
  return rest > 0 ? `${shown} and ${rest} more` : shown
}

const files = (count: number): string =>
  `${count} file${count === 1 ? '' : 's'}`

const extensionOf = (path: string): string =>
  extname(path).slice(1).toLowerCase()

export type GitLfsCheckOptions = {
  /** Release mode: an unfetched pointer is an error. */
  strict?: boolean
  /** Whether the `git lfs` command is there. Asked of git unless given. */
  hasGitLfs?: (dir: string) => Promise<boolean>
}

const gitLfsRuns = async (dir: string): Promise<boolean> =>
  (await run(dir, ['lfs', 'version'])).code === 0

/** The files in the index under `dir`; conflicted, symlink and submodule entries are left out. */
const indexEntries = async (dir: string): Promise<IndexEntry[]> =>
  nulList(await read(dir, ['ls-files', '-z', '-s'])).flatMap((line) => {
    const tab = line.indexOf('\t')
    const [mode, sha, stage] = line.slice(0, tab).split(' ')
    return mode!.startsWith('100') && stage === '0'
      ? [{ path: line.slice(tab + 1), sha: sha! }]
      : []
  })

/** The `.gitattributes` a fix belongs in: the project's own, else the repository's. */
const attributesFileFor = async (dir: string): Promise<string> => {
  const own = join(dir, '.gitattributes')
  if (existsSync(own)) return own
  const up = (await read(dir, ['rev-parse', '--show-cdup']))
    .toString('utf8')
    .trim()
  const top = join(resolve(dir, up || '.'), '.gitattributes')
  return existsSync(top) ? top : own
}

const pushHookFinding = async (dir: string): Promise<Finding | undefined> => {
  const hook = resolve(
    dir,
    (await read(dir, ['rev-parse', '--git-path', 'hooks/pre-push']))
      .toString('utf8')
      .trim()
  )
  const managed = (await run(dir, ['config', 'core.hooksPath'])).code === 0
  // husky points git at stubs in `.husky/_`; the hook people edit sits above.
  const scripts =
    basename(dirname(hook)) === '_'
      ? [hook, join(dirname(dirname(hook)), 'pre-push')]
      : [hook]
  for (const script of scripts) {
    if (/git[ -]lfs/.test(await readFile(script, 'utf8').catch(() => ''))) {
      return undefined
    }
  }
  const own = scripts.at(-1)!
  return {
    id: 'git-lfs-no-push-hook',
    severity: 'info',
    message:
      'No pre-push hook uploads Git LFS files, so a push can send pointers without their content',
    path: own,
    fixHint: managed
      ? `core.hooksPath is set: add \`git lfs pre-push "$@"\` to ${own}.`
      : 'Run `git lfs install --local`, or call `git lfs pre-push "$@"` from your own pre-push hook.',
  }
}

const setupFinding = async (
  dir: string,
  attributesPath: string,
  hasGitLfs: (dir: string) => Promise<boolean>
): Promise<Finding | undefined> => {
  if (!(await hasGitLfs(dir))) {
    return {
      id: 'git-lfs-missing',
      severity: 'warn',
      message:
        'This project routes files to Git LFS and the git-lfs command is not available',
      path: attributesPath,
      fixHint:
        'Install git-lfs (https://git-lfs.com), then run `git lfs install --local` in the repository.',
    }
  }
  const configured = await run(dir, [
    'config',
    '--get-regexp',
    '^filter\\.lfs\\.(clean|process)$',
  ])
  if (configured.code !== 0) {
    return {
      id: 'git-lfs-not-initialized',
      severity: 'warn',
      message:
        'Git LFS is not set up for this repository, so files routed to it are committed as plain git content',
      path: attributesPath,
      fixHint: 'Run `git lfs install --local` in the repository.',
    }
  }
  return pushHookFinding(dir)
}

const skipped = (dir: string, error: unknown): Finding => ({
  id: 'git-lfs-skipped',
  severity: 'info',
  message: `Git LFS check skipped: ${error instanceof Error ? error.message : String(error)}`,
  path: dir,
  fixHint:
    'Run the failing git command in the project to see why it cannot answer.',
})

const inspect = async (
  dir: string,
  options: GitLfsCheckOptions,
  findings: Finding[]
): Promise<void> => {
  const binary = new Set(LFS_EXTENSIONS)
  const tracked = await indexEntries(dir)
  const paths = tracked.map((entry) => entry.path)
  const probes = LFS_EXTENSIONS.map((extension) => `probe.${extension}`)
  const filters = await filtersOf(dir, [...paths, ...probes])
  const filterOf = (path: string) => filters.get(path) ?? 'unspecified'
  const attributesPath = await attributesFileFor(dir)

  const unrouted = paths.filter(
    (path) => binary.has(extensionOf(path)) && filterOf(path) === 'unspecified'
  )
  const routed = tracked.filter((entry) => filterOf(entry.path) === 'lfs')
  const unprobed = LFS_EXTENSIONS.filter(
    (extension) => filterOf(`probe.${extension}`) === 'unspecified'
  )
  // A rule scoped to a path does not reach the probe at the project root.
  const settled = new Set(paths.map(extensionOf))
  for (const path of unrouted) settled.delete(extensionOf(path))
  const uncovered = unprobed.filter((extension) => !settled.has(extension))

  if (unrouted.length) {
    const types = [...new Set(unrouted.map(extensionOf))]
    findings.push({
      id: 'git-lfs-untracked-file',
      severity: 'warn',
      message: `${files(unrouted.length)} of a binary type not kept in Git LFS: ${named(unrouted)}`,
      path: join(dir, unrouted[0]!),
      fixHint: `Add to .gitattributes: ${types.map(lfsAttributesLine).join(' | ')}. Then \`git add --renormalize .\` and commit; history is not rewritten. To keep a file in git on purpose, give its path \`-filter\` in .gitattributes.`,
    })
  }

  if (uncovered.length) {
    findings.push({
      id: 'git-lfs-attributes',
      severity: 'info',
      message: `.gitattributes does not route ${uncovered.length} of ${LFS_EXTENSIONS.length} binary types to Git LFS: ${named(uncovered)}`,
      path: attributesPath,
      fixHint: `Add these lines to .gitattributes:\n${lfsGitattributesLines(uncovered).join('\n')}`,
    })
  }

  const pointers: string[] = []
  for (const path of paths) {
    const filter = filterOf(path)
    const expected =
      filter === 'lfs' ||
      (filter === 'unspecified' && binary.has(extensionOf(path)))
    if (expected && (await isPointerFile(join(dir, path)))) pointers.push(path)
  }
  if (pointers.length) {
    findings.push({
      id: 'git-lfs-pointer',
      severity: options.strict ? 'error' : 'warn',
      message: `${files(pointers.length)} still an LFS pointer, so a build from this checkout ships a text stub: ${named(pointers)}`,
      path: join(dir, pointers[0]!),
      fixHint:
        'Run `git lfs pull`. In CI, check out with LFS (actions/checkout: `lfs: true`). "validate": { "rules": { "git-lfs-pointer": "error" } } fails every run on this; "off" silences a job that never reads these files.',
    })
  }

  // Setup matters once something is meant to go through LFS.
  if (routed.length || unprobed.length < LFS_EXTENSIONS.length) {
    const setup = await setupFinding(
      dir,
      attributesPath,
      options.hasGitLfs ?? gitLfsRuns
    )
    if (setup) findings.push(setup)
  }

  const raw = await rawBlobs(dir, routed)
  if (raw.length) {
    findings.push({
      id: 'git-lfs-raw-blob',
      severity: 'warn',
      message: `${files(raw.length)} routed to Git LFS but committed as plain git content: ${named(raw)}`,
      path: join(dir, raw[0]!),
      fixHint:
        'With git-lfs installed, run `git add --renormalize .` and commit. The old content stays in history, which this does not rewrite.',
    })
  }
}

const rulesOf = async (
  dir: string
): Promise<Record<string, RuleLevel> | undefined> => {
  const project = await loadProject(dir).catch(() => null)
  const validate = project?.config.validate as
    { rules?: Record<string, RuleLevel> } | undefined
  return validate?.rules
}

/**
 * Binary files belong in Git LFS: the attributes name their types, committed
 * content is a pointer, and the checkout holds the real files. Nothing here
 * changes the repository, and a git that cannot answer skips the rest.
 */
export const runGitLfsChecks = async (
  dir: string,
  options: GitLfsCheckOptions = {}
): Promise<Finding[]> => {
  if (!(await isGitWorkTree(dir))) return []
  const findings: Finding[] = []
  try {
    await inspect(dir, options, findings)
  } catch (error) {
    findings.push(skipped(dir, error))
  }
  return applyRuleSeverity(findings, await rulesOf(dir))
}
