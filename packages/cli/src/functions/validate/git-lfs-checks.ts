import { spawn } from 'node:child_process'
import { open, readFile, stat } from 'node:fs/promises'
import { extname, join, resolve } from 'node:path'
import { envWithoutInheritedRepo } from '../../utils/git.js'
import {
  LFS_EXTENSIONS,
  lfsAttributesLine,
  lfsGitattributesLines,
} from '../../utils/lfs-file-types.js'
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
    const child = spawn('git', args, { cwd, env: envWithoutInheritedRepo() })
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

/** The paths whose committed content is the file itself and not an LFS pointer. */
const rawBlobs = async (
  dir: string,
  entries: { path: string; sha: string }[]
): Promise<string[]> => {
  if (!entries.length) return []
  const sizes = (
    await read(
      dir,
      ['cat-file', '--batch-check=%(objectsize)'],
      entries.map((e) => e.sha).join('\n') + '\n'
    )
  )
    .toString('utf8')
    .split('\n')
  const raw: string[] = []
  for (const [index, entry] of entries.entries()) {
    const size = Number(sizes[index])
    // LFS stores an empty file as an empty blob.
    if (!size) continue
    if (
      size >= POINTER_LIMIT ||
      !isPointer(await read(dir, ['cat-file', 'blob', entry.sha]))
    ) {
      raw.push(entry.path)
    }
  }
  return raw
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
  /** Whether the `git lfs` command is there. Asked of git unless given. */
  hasGitLfs?: (dir: string) => Promise<boolean>
}

const gitLfsRuns = async (dir: string): Promise<boolean> =>
  (await run(dir, ['lfs', 'version'])).code === 0

/**
 * Binary files belong in Git LFS: the attributes name their types, committed
 * content is a pointer, and the checkout holds the real files. Nothing here
 * changes the repository.
 */
export const runGitLfsChecks = async (
  dir: string,
  options: GitLfsCheckOptions = {}
): Promise<Finding[]> => {
  if (!(await isGitWorkTree(dir))) return []
  const binary = new Set(LFS_EXTENSIONS)
  const attributesPath = join(dir, '.gitattributes')

  const tracked = nulList(await read(dir, ['ls-files', '-z', '-s'])).flatMap(
    (line) => {
      const tab = line.indexOf('\t')
      const [mode, sha] = line.slice(0, tab).split(' ')
      // symlinks and submodules have no content of their own to keep in LFS
      return mode!.startsWith('100')
        ? [{ path: line.slice(tab + 1), sha: sha! }]
        : []
    }
  )
  const untracked = nulList(
    await read(dir, ['ls-files', '-z', '--others', '--exclude-standard'])
  )
  const paths = [...new Set([...tracked.map((e) => e.path), ...untracked])]
  const probes = LFS_EXTENSIONS.map((extension) => `probe.${extension}`)
  const filters = await filtersOf(dir, [...paths, ...probes])
  const filterOf = (path: string) => filters.get(path) ?? 'unspecified'

  const unrouted = paths.filter(
    (path) => binary.has(extensionOf(path)) && filterOf(path) === 'unspecified'
  )
  const routed = paths.filter((path) => filterOf(path) === 'lfs')
  const uncovered = LFS_EXTENSIONS.filter(
    (extension) => filterOf(`probe.${extension}`) === 'unspecified'
  )

  const findings: Finding[] = []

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
      message: `.gitattributes does not route ${uncovered.length} of ${LFS_EXTENSIONS.length} binary types to Git LFS: ${uncovered.join(', ')}`,
      path: attributesPath,
      fixHint: `Add these lines to .gitattributes:\n${lfsGitattributesLines(uncovered).join('\n')}`,
    })
  }

  const routedSet = new Set(routed)
  const raw = await rawBlobs(
    dir,
    tracked.filter((entry) => routedSet.has(entry.path))
  )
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
      severity: 'error',
      message: `${files(pointers.length)} still an LFS pointer, so a build from this checkout ships a text stub: ${named(pointers)}`,
      path: join(dir, pointers[0]!),
      fixHint:
        'Run `git lfs pull`. In CI, check out with LFS (actions/checkout: `lfs: true`). A job that never reads these files can set "validate": { "rules": { "git-lfs-pointer": "warn" } }.',
    })
  }

  // Setup matters once something is meant to go through LFS.
  if (routed.length || uncovered.length < LFS_EXTENSIONS.length) {
    if (!(await (options.hasGitLfs ?? gitLfsRuns)(dir))) {
      findings.push({
        id: 'git-lfs-missing',
        severity: 'warn',
        message:
          'This project routes files to Git LFS and the git-lfs command is not available',
        path: attributesPath,
        fixHint:
          'Install git-lfs (https://git-lfs.com), then run `git lfs install --local` in the repository.',
      })
    } else {
      const configured = await run(dir, [
        'config',
        '--get-regexp',
        '^filter\\.lfs\\.(clean|process)$',
      ])
      if (configured.code !== 0) {
        findings.push({
          id: 'git-lfs-not-initialized',
          severity: 'warn',
          message:
            'Git LFS is not set up for this repository, so files routed to it are committed as plain git content',
          path: attributesPath,
          fixHint: 'Run `git lfs install --local` in the repository.',
        })
      } else {
        const hook = resolve(
          dir,
          (await read(dir, ['rev-parse', '--git-path', 'hooks/pre-push']))
            .toString('utf8')
            .trim()
        )
        const script = await readFile(hook, 'utf8').catch(() => '')
        if (!/git[ -]lfs/.test(script)) {
          findings.push({
            id: 'git-lfs-no-push-hook',
            severity: 'info',
            message:
              'No pre-push hook uploads Git LFS files, so a push can send pointers without their content',
            path: hook,
            fixHint:
              'Run `git lfs install --local`, or call `git lfs pre-push "$@"` from your own pre-push hook.',
          })
        }
      }
    }
  }

  return applyRuleSeverity(findings, await rulesOf(dir))
}

const rulesOf = async (
  dir: string
): Promise<Record<string, RuleLevel> | undefined> => {
  try {
    const config = JSON.parse(
      await readFile(join(dir, 'pikku.config.json'), 'utf8')
    ) as { validate?: { rules?: Record<string, RuleLevel> } }
    return config.validate?.rules
  } catch {
    return undefined
  }
}
