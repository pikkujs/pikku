import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { dirname, join, resolve } from 'path'
import { PikkuError } from '@pikku/core/errors'
import { pikkuSessionlessFunc } from '#pikku/function'
import {
  git,
  headSha,
  isAncestor,
  isWorkingTreeClean,
  resolveRef,
} from '../../utils/git.js'
import { loadManifest } from '../../utils/contract-versions.js'
import { loadSurface, readSurface, type Surface } from '../../utils/surface.js'
import {
  computeSurfaceDiff,
  type SurfaceChanges,
  type Verdict,
} from '../../utils/surface-diff.js'
import {
  bumpVersion,
  CHANGELOG_FILE,
  CHANGELOG_TITLE,
  COMMIT_FORMAT,
  findSnapshotFile,
  LEGACY_SNAPSHOT_FILE,
  parseCommits,
  prependChangelog,
  readPackageVersion,
  releaseNotes,
  renderChangelogSection,
  serializeSnapshot,
  setPackageVersion,
  SNAPSHOT_FILE,
  type ReleaseNote,
} from '../../utils/release.js'

type ReleaseConfig = {
  rootDir: string
  outDir: string
  release?: {
    trunk?: string
    production?: string
    branch?: string
    remote?: string
  }
}

const FAIL_LEVELS = ['major', 'minor', 'patch'] as const
type FailLevel = (typeof FAIL_LEVELS)[number]
const SEVERITY: Record<FailLevel, number> = { patch: 0, minor: 1, major: 2 }

function settings(config: ReleaseConfig) {
  return {
    trunk: config.release?.trunk ?? 'staging',
    production: config.release?.production ?? 'main',
    branch: config.release?.branch ?? 'release/next',
    remote: config.release?.remote ?? 'origin',
  }
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify(value, null, 2) + '\n', 'utf-8')
}

async function currentSurface(config: ReleaseConfig): Promise<Surface> {
  const manifest = await loadManifest(
    join(config.rootDir, 'versions.pikku.json')
  )
  return readSurface(resolve(config.rootDir, config.outDir), manifest)
}

async function remoteBranchSha(
  remote: string,
  branch: string,
  cwd: string
): Promise<string | null> {
  return resolveRef(`refs/remotes/${remote}/${branch}`, cwd)
}

async function fetchRemote(remote: string, cwd: string): Promise<void> {
  await git(['fetch', '--quiet', '--prune', '--tags', remote], cwd)
}

async function assertProductionBehindTrunk(
  s: ReturnType<typeof settings>,
  productionSha: string | null,
  trunkSha: string,
  cwd: string
): Promise<void> {
  if (!productionSha) return
  if (await isAncestor(productionSha, trunkSha, cwd)) return
  throw new PikkuError(
    `${s.remote}/${s.production} has commits ${s.remote}/${s.trunk} does not. Merge ${s.production} into ${s.trunk} (with a merge commit, not a squash) before releasing.`
  )
}

type ReleaseRefs = {
  trunk: string
  trunkSha: string
  production: string
  productionSha: string | null
}

const assertClean = async (cwd: string): Promise<void> => {
  if (await isWorkingTreeClean(cwd)) return
  throw new PikkuError('The working tree has uncommitted changes.')
}

/** Trunk and production as branches on the remote, which HEAD has to match. */
async function remoteRefs(
  s: ReturnType<typeof settings>,
  cwd: string
): Promise<ReleaseRefs> {
  await fetchRemote(s.remote, cwd)
  const trunkSha = await remoteBranchSha(s.remote, s.trunk, cwd)
  if (!trunkSha) {
    throw new PikkuError(
      `${s.remote}/${s.trunk} does not exist. To release from the current branch, without a remote, pass --local.`
    )
  }
  if ((await headSha(cwd)) !== trunkSha) {
    throw new PikkuError(
      `HEAD is not ${s.remote}/${s.trunk}. Check out ${s.trunk} at ${trunkSha.slice(0, 7)} and run \`pikku all\` before preparing a release.`
    )
  }
  await assertClean(cwd)
  const productionSha = await remoteBranchSha(s.remote, s.production, cwd)
  await assertProductionBehindTrunk(s, productionSha, trunkSha, cwd)
  return { trunk: s.trunk, trunkSha, production: s.production, productionSha }
}

const versionAt = async (rev: string, cwd: string): Promise<string | null> => {
  try {
    return readPackageVersion(await git(['show', `${rev}:./package.json`], cwd))
  } catch {
    return null
  }
}

/** The last commit that changed the app's version, which every release does. */
async function lastReleaseSha(cwd: string): Promise<string | null> {
  const touched = await git(
    ['log', '--format=%H', '-G"version"', '--', 'package.json'],
    cwd
  )
  for (const sha of touched.split('\n').filter(Boolean)) {
    const previous = await versionAt(`${sha}^`, cwd)
    if (previous && previous !== (await versionAt(sha, cwd))) return sha
  }
  if ((await git(['rev-parse', '--is-shallow-repository'], cwd)) === 'true') {
    throw new PikkuError(
      'This clone does not reach back to the last release. Run `git fetch --unshallow` first.'
    )
  }
  return null
}

/** The branch that is checked out, with no remote asked. */
async function localRefs(cwd: string): Promise<ReleaseRefs> {
  await assertClean(cwd)
  const trunk = await git(['rev-parse', '--abbrev-ref', 'HEAD'], cwd)
  if (trunk === 'HEAD') {
    throw new PikkuError(
      'No branch is checked out. Check out the branch to release from.'
    )
  }
  return {
    trunk,
    trunkSha: await headSha(cwd),
    production: trunk,
    productionSha: await lastReleaseSha(cwd),
  }
}

export type ReleaseDiffInput = {
  against?: string
  out?: string
  failOn?: string
}
export type ReleaseDiffResult = {
  mode: 'compare'
  written: string
} & SurfaceChanges

export async function diffSurface(
  config: ReleaseConfig,
  input: ReleaseDiffInput
): Promise<ReleaseDiffResult> {
  const baselineName = findSnapshotFile(config.rootDir) ?? SNAPSHOT_FILE
  const against = input.against ?? join(config.rootDir, baselineName)
  if (!input.against && !existsSync(against)) {
    throw new PikkuError(
      `No ${SNAPSHOT_FILE} to compare against. Run \`pikku release init\`, or pass --against <path|url>.`
    )
  }

  const [before, after] = await Promise.all([
    loadSurface(against),
    currentSurface(config),
  ])
  const changes = computeSurfaceDiff(
    before,
    after,
    input.against ?? baselineName
  )
  const out = input.out
    ? resolve(config.rootDir, input.out)
    : join(resolve(config.rootDir, config.outDir), 'changes.gen.json')
  writeJson(out, changes)

  const failOn = input.failOn as FailLevel | undefined
  if (failOn) {
    if (!FAIL_LEVELS.includes(failOn)) {
      throw new PikkuError(
        `--fail-on must be one of ${FAIL_LEVELS.join(', ')}, got '${failOn}'.`
      )
    }
    if (SEVERITY[changes.verdict] >= SEVERITY[failOn]) {
      throw new PikkuError(
        `Release is ${changes.verdict} against ${changes.baseline}, at or above --fail-on ${failOn}. See ${out}.`
      )
    }
  }

  return { mode: 'compare', written: out, ...changes }
}

export type ReleaseSnapshotInput = { out?: string }
export type ReleaseSnapshotResult = {
  mode: 'emit'
  surface: Surface
  written: string | null
}

export async function snapshotSurface(
  config: ReleaseConfig,
  input: ReleaseSnapshotInput
): Promise<ReleaseSnapshotResult> {
  const surface = await currentSurface(config)
  const out = input.out ? resolve(config.rootDir, input.out) : null
  if (out) {
    mkdirSync(dirname(out), { recursive: true })
    writeFileSync(out, serializeSnapshot(surface), 'utf-8')
  }
  return { mode: 'emit', surface, written: out }
}

export const pikkuReleaseDiff = pikkuSessionlessFunc<
  ReleaseDiffInput,
  ReleaseDiffResult
>({
  func: async ({ config }, input) => diffSurface(config, input ?? {}),
})

export const pikkuReleaseSnapshot = pikkuSessionlessFunc<
  ReleaseSnapshotInput,
  ReleaseSnapshotResult
>({
  func: async ({ config }, input) => snapshotSurface(config, input ?? {}),
})

export type ReleaseInitInput = { force?: boolean }
export type ReleaseInitResult = {
  version: string
  written: string[]
  skipped: string[]
}

export const pikkuReleaseInit = pikkuSessionlessFunc<
  ReleaseInitInput,
  ReleaseInitResult
>({
  func: async ({ config }, input) => {
    const packagePath = join(config.rootDir, 'package.json')
    if (!existsSync(packagePath)) {
      throw new PikkuError(`No package.json in ${config.rootDir}.`)
    }
    const version = readPackageVersion(readFileSync(packagePath, 'utf-8'))
    bumpVersion(version, 'patch')

    const written: string[] = []
    const skipped: string[] = []

    const snapshotPath = join(config.rootDir, SNAPSHOT_FILE)
    if (findSnapshotFile(config.rootDir) && !input?.force) {
      skipped.push(findSnapshotFile(config.rootDir)!)
    } else {
      await snapshotSurface(config, { out: snapshotPath })
      rmSync(join(config.rootDir, LEGACY_SNAPSHOT_FILE), { force: true })
      written.push(SNAPSHOT_FILE)
    }

    const changelogPath = join(config.rootDir, CHANGELOG_FILE)
    if (existsSync(changelogPath)) {
      skipped.push(CHANGELOG_FILE)
    } else {
      writeFileSync(changelogPath, `${CHANGELOG_TITLE}\n`, 'utf-8')
      written.push(CHANGELOG_FILE)
    }

    return { version, written, skipped }
  },
})

export type ReleasePrepareInput = {
  dryRun?: boolean
  goLive?: boolean
  local?: boolean
}
export type ReleasePrepareResult =
  | { status: 'nothing'; trunk: string; trunkSha: string }
  | {
      status: 'prepared' | 'dry-run'
      branch: string
      trunk: string
      trunkSha: string
      production: string
      productionSha: string | null
      previousVersion: string
      version: string
      level: Verdict
      surface: SurfaceChanges
      commits: number
      notes: ReleaseNote[]
      changelog: string
      files: string[]
    }

export const pikkuReleasePrepare = pikkuSessionlessFunc<
  ReleasePrepareInput,
  ReleasePrepareResult
>({
  func: async ({ config }, input) => {
    const s = settings(config)
    const cwd = config.rootDir

    const { trunk, trunkSha, production, productionSha } = input?.local
      ? await localRefs(cwd)
      : await remoteRefs(s, cwd)

    const range = productionSha ? `${productionSha}..${trunkSha}` : trunkSha
    const commits = parseCommits(
      await git(['log', '--no-merges', `--format=${COMMIT_FORMAT}`, range], cwd)
    )
    if (commits.length === 0 && !input?.goLive) {
      return { status: 'nothing', trunk, trunkSha }
    }

    const snapshotPath = join(cwd, SNAPSHOT_FILE)
    const legacyPath = join(cwd, LEGACY_SNAPSHOT_FILE)
    const baselinePath = existsSync(snapshotPath) ? snapshotPath : legacyPath
    const migrating = baselinePath === legacyPath && existsSync(legacyPath)
    if (!existsSync(baselinePath)) {
      throw new PikkuError(
        `No ${SNAPSHOT_FILE} on ${trunk}. Run \`pikku release init\` and commit what it writes.`
      )
    }
    const [before, after] = await Promise.all([
      loadSurface(baselinePath),
      currentSurface(config),
    ])
    const surface = computeSurfaceDiff(
      before,
      after,
      migrating ? LEGACY_SNAPSHOT_FILE : SNAPSHOT_FILE
    )

    const packagePath = join(cwd, 'package.json')
    const packageJson = readFileSync(packagePath, 'utf-8')
    const previousVersion = readPackageVersion(packageJson)
    const level = surface.verdict
    let version: string
    try {
      version = bumpVersion(previousVersion, level, input?.goLive)
    } catch (e) {
      throw new PikkuError((e as Error).message)
    }
    const changelog = renderChangelogSection({
      version,
      date: new Date().toISOString().slice(0, 10),
      changes: surface,
      commits,
    })

    const prefix = await git(['rev-parse', '--show-prefix'], cwd)
    const result: ReleasePrepareResult = {
      status: input?.dryRun ? 'dry-run' : 'prepared',
      branch: s.branch,
      trunk,
      trunkSha,
      production,
      productionSha,
      previousVersion,
      version,
      level,
      surface,
      commits: commits.length,
      notes: releaseNotes(commits),
      changelog,
      files: [
        'package.json',
        CHANGELOG_FILE,
        SNAPSHOT_FILE,
        ...(migrating ? [LEGACY_SNAPSHOT_FILE] : []),
      ].map((file) => `${prefix}${file}`),
    }
    if (input?.dryRun) return result

    const changelogPath = join(cwd, CHANGELOG_FILE)
    writeFileSync(packagePath, setPackageVersion(packageJson, version), 'utf-8')
    writeFileSync(
      changelogPath,
      prependChangelog(
        existsSync(changelogPath) ? readFileSync(changelogPath, 'utf-8') : null,
        changelog
      ),
      'utf-8'
    )
    writeFileSync(snapshotPath, serializeSnapshot(after), 'utf-8')
    if (migrating) rmSync(legacyPath)
    writeJson(join(resolve(cwd, config.outDir), 'release.gen.json'), result)
    return result
  },
})
