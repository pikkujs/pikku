import { readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { CloudPreconditionError } from '@pikku/cli/addon-support'
import {
  defaultCompareDir,
  discoverPages,
  findWorkspaceRoot,
  readReference,
  routeExists,
  routeFor,
  type AppPage,
  type CompareRow,
  type ReferenceShot,
} from '@pikku/cli/addon-support/pages'
import {
  DEFAULT_THRESHOLD,
  embeddedScreenshots,
  IMPORTER_FILE,
  isCloneProject,
  readSites,
  REFERENCES_DIR,
  referenceImporters,
  referenceProblem,
  touchedPages,
  type Site,
} from './page-reference.js'
import { definedEnv, type PikkuCli } from './check-gate.js'
import { HarnessInfraError, runCli } from '@pikku/harness/engine'

/**
 * The page gate on `pikku changes done`. A project rebuilt from a captured
 * original keeps its reference in `artifacts/references/<site>/`; a change
 * that touched one of the frontend's pages is not done until
 * `pikku ui pages compare` has photographed those pages at HEAD and each is
 * within the threshold of the original. Prompt text asking a model to compare
 * did not make it compare; a refusal does.
 *
 * A page over the threshold is refused with its numbers and the compare's
 * style differences, so it gets fixed; there is no waiver here, since whoever
 * runs `done` (a builder too) could give one.
 *
 * A builder (PIKKU_CHANGES_BUILDER=1) is held harder, since it is the one that
 * wants to finish: the threshold is
 * PIKKU_COMPARE_THRESHOLD or the base branch's pikku.config.json (not the one
 * it can edit in its worktree), and `done` runs the compare itself instead of
 * reading a report from disk. A change that declares pages with no reference
 * screenshot, or a frontend change that declares none and touched no page
 * file, is refused in a clone (one that touched pages is held to those).
 *
 * In a clone project (see `isCloneProject`) the gate fails closed: a change
 * that touched pages is refused while the reference is not a capture made by
 * `pikku ui pages capture` (no screenshots, no style.json, or the original's
 * pictures not downloaded), with the command to run.
 */

export type Git = (args: string[]) => Promise<string>

export type PageGateOutcome =
  | { kind: 'skip'; why: string }
  | { kind: 'pass'; pages: string[] }
  | { kind: 'refuse'; message: string }

export interface PageGateInput {
  git: Git
  /** Where `done` runs: the nearest pikku.config.json above it is the project's. */
  cwd: string
  /** The pikku CLI a builder's done runs the compare with. */
  cli: PikkuCli
  env?: NodeJS.ProcessEnv
  /** For the refusal: `#12`. */
  label?: string
  discover?: (workspaceRoot: string) => Promise<AppPage[]>
  /**
   * The pages the change declared (the `Pages:` line its plan filed). The
   * change is held to exactly these, whatever files it touched: a shared
   * `$slug` route then answers for its own pages, not for every page.
   */
  pages?: string[]
  /** The new pages the change declared (no original to compare with): not held to a compare. */
  newPages?: string[]
  /** The change is a frontend change: in a clone it has to declare its pages. */
  frontend?: boolean
  /** Runs `pikku ui pages compare` (a builder's done runs it itself). */
  compare?: CompareRun
}

export type CompareRun = (args: {
  cwd: string
  cli: PikkuCli
  env: NodeJS.ProcessEnv
  reference: string
  app: string
  ids: string[]
  out: string
  /** Shell commands for the compare to run once its backend answers: the references' importers. */
  afterStart?: string[]
}) => Promise<{ code: number; output: string }>

/** `pikku ui pages compare`; a run that could not finish says why in its output. */
const runCompare: CompareRun = async ({
  cwd,
  cli: [binary, ...prefix],
  env,
  reference,
  app,
  ids,
  out,
  afterStart = [],
}) => {
  try {
    await runCli(
      [
        ...prefix,
        'ui',
        'pages',
        'compare',
        '--reference',
        reference,
        '--app',
        app,
        '--page',
        ids.join(','),
        '--out',
        out,
        ...(afterStart.length ? ['--after-start', afterStart.join('\n')] : []),
      ],
      {
        cwd,
        binary,
        parse: () => [],
        okCodes: [0],
        timeoutMs: 900_000 + afterStart.length * 180_000,
        env: definedEnv(env),
      }
    )
    return { code: 0, output: '' }
  } catch (error) {
    if (!(error instanceof HarnessInfraError)) throw error
    return {
      code: error.exitCode ?? 1,
      output: error.output ?? error.message,
    }
  }
}

/**
 * The threshold a builder is held to: PIKKU_COMPARE_THRESHOLD, else the
 * base branch's pikku.config.json, else the default. Never the worktree's
 * own config, which the builder can raise and commit.
 */
async function builderThreshold(
  git: Git,
  env: NodeJS.ProcessEnv,
  base: string | null,
  configPath: string | null
): Promise<number> {
  const fromEnv = Number(env.PIKKU_COMPARE_THRESHOLD)
  if (env.PIKKU_COMPARE_THRESHOLD && Number.isFinite(fromEnv)) return fromEnv
  if (base && configPath) {
    try {
      const config = JSON.parse(await git(['show', `${base}:${configPath}`]))
      const configured = Number(config?.pagesCompare?.threshold)
      if (Number.isFinite(configured)) return configured
    } catch {}
  }
  return DEFAULT_THRESHOLD
}

interface Report {
  reference?: string
  gitSha?: string | null
  dirty?: boolean | null
  generatedAt?: string
  rows?: CompareRow[]
  /** What the commands handed to the compare (the importers) did, when it was given any. */
  afterStart?: { ran: boolean; failures: string[] } | null
}

/** A refusal when the importers handed to the compare ran and failed; a page cannot be judged on content that did not come in. */
const importerFailure = (report: Report, label: string): string | null =>
  report.afterStart?.failures.length
    ? `${label}: an importer (artifacts/references/<site>/import.ts) failed against an empty app, so the pages cannot be judged and the content does not come in. Fix the importer, commit, and run done again.\n\n${report.afterStart.failures.join('\n\n')}`
    : null

/** Each `artifacts/references/<site>/` holding at least one `<id>-<width>` screenshot. */
export function referenceSites(top: string): Site[] {
  return readSites(top, readReference)
}

/** The nearest pikku.config.json from `cwd` up to `top`, else the first one with frontends below `top`. */
export function findConfig(
  top: string,
  cwd: string
): { dir: string; config: Record<string, any> } | null {
  const read = (dir: string) => {
    try {
      return JSON.parse(readFileSync(join(dir, 'pikku.config.json'), 'utf8'))
    } catch {
      return null
    }
  }
  for (let dir = resolve(cwd); ; dir = dirname(dir)) {
    const config = read(dir)
    if (config) return { dir, config }
    if (dir === top || dir === dirname(dir) || !dir.startsWith(top)) break
  }
  const found: Array<{ dir: string; config: Record<string, any> }> = []
  const walk = (dir: string, depth: number) => {
    const config = read(dir)
    if (config) found.push({ dir, config })
    if (depth === 0) return
    let entries: string[] = []
    try {
      entries = readdirSync(dir)
    } catch {}
    for (const name of entries.sort()) {
      if (name.startsWith('.') || name === 'node_modules') continue
      const sub = join(dir, name)
      try {
        if (statSync(sub).isDirectory()) walk(sub, depth - 1)
      } catch {}
    }
  }
  walk(top, 3)
  return found.find((f) => f.config.frontends) ?? found[0] ?? null
}

/**
 * The files this change set touched, relative to the repo root. Nothing
 * records the branch a changeset was raised from (`claim --worktree` cuts
 * `changeset/<slug>` from wherever it ran), so the base is the nearest branch
 * point: of every other local branch, the merge-base with HEAD that has the
 * fewest commits after it, leaving out branches that already contain HEAD.
 * With no such branch, the files of the HEAD commit.
 */
export async function touchedFiles(
  git: Git
): Promise<{ base: string | null; files: string[] }> {
  const head = (await git(['rev-parse', 'HEAD'])).trim()
  const current = (await git(['rev-parse', '--abbrev-ref', 'HEAD'])).trim()
  const branches = (
    await git(['for-each-ref', '--format=%(refname:short)', 'refs/heads'])
  )
    .split('\n')
    .map((b) => b.trim())
    .filter((b) => b && b !== current)
  let best: { branch: string; base: string; ahead: number } | null = null
  for (const branch of branches) {
    const base = (
      await git(['merge-base', 'HEAD', branch]).catch(() => '')
    ).trim()
    if (!base || base === head) continue
    const ahead = Number(
      (await git(['rev-list', '--count', `${base}..HEAD`])).trim()
    )
    if (!best || ahead < best.ahead) best = { branch, base, ahead }
  }
  const list = (out: string) =>
    out
      .split('\n')
      .map((f) => f.trim())
      .filter(Boolean)
  if (best)
    return {
      base: best.branch,
      files: list(await git(['diff', '--name-only', best.base, 'HEAD'])),
    }
  return {
    base: null,
    files: list(
      await git([
        'diff-tree',
        '--root',
        '--no-commit-id',
        '--name-only',
        '-r',
        'HEAD',
      ])
    ),
  }
}

const shortSha = (sha?: string | null) => (sha ? sha.slice(0, 7) : 'unknown')

export async function checkPageGate({
  git,
  cwd,
  cli,
  env = process.env,
  label = 'This change',
  discover = (root) => discoverPages(root),
  pages: declaredPages = [],
  newPages = [],
  frontend = false,
  compare = runCompare,
}: PageGateInput): Promise<PageGateOutcome> {
  const builder = env.PIKKU_CHANGES_BUILDER === '1'

  const top = resolve((await git(['rev-parse', '--show-toplevel'])).trim())
  const sites = referenceSites(top)
  const clone = isCloneProject(top)
  if (!sites.length && !clone)
    return { kind: 'skip', why: `no reference under ${REFERENCES_DIR}` }
  // Whatever the compare says, a page that is the original's screenshot is not a page.
  const cheats = embeddedScreenshots(top, sites)
  if (cheats.length)
    return {
      kind: 'refuse',
      message: [
        `${label} is refused: the app shows the original's screenshots as its pages.`,
        ...cheats.slice(0, 10).map((line) => `  ${line}`),
        cheats.length > 10 ? `  … and ${cheats.length - 10} more` : '',
        "The screenshots are the answer key, not material. Build each page from the original's text (as i18n messages), its pictures (artifacts/references/<site>/pictures/), its colours, fonts and layout (the .style.json and .layout.json files). Delete these files and build the page.",
      ]
        .filter(Boolean)
        .join('\n'),
    }

  const found = findConfig(top, cwd)
  const configDir = found?.dir ?? top
  const workspaceRoot = findWorkspaceRoot(configDir)

  const { base, files } = await touchedFiles(git)
  const configured = Number(found?.config?.pagesCompare?.threshold)
  const threshold = builder
    ? await builderThreshold(
        git,
        env,
        base,
        found
          ? relative(top, join(found.dir, 'pikku.config.json'))
              .split(sep)
              .join('/')
          : null
      )
    : Number.isFinite(configured)
      ? configured
      : DEFAULT_THRESHOLD
  const pages = await discover(workspaceRoot)
  const asPath = (page: string) =>
    (page.startsWith('/') ? page : routeFor(page)).replace(/\/+$/, '') || '/'
  const declared = [...new Set(declaredPages.map(asPath))]
  // each declared page as its route's page (named by its own path); one with
  // no route yet stands in as itself, so its compare row says MISSING
  const allTouched = declared.length
    ? pages.length
      ? declared.map((path): AppPage => ({
          ...(pages.find((p) => routeExists(path, [p.path])) ?? {
            ...pages[0]!,
            file: '',
            params: [],
          }),
          path,
        }))
      : []
    : touchedPages(
        pages,
        workspaceRoot,
        files.map((f) => resolve(top, f))
      )
  // new pages have no original to compare with: they are not held to a compare
  const isNew = (path: string) => newPages.some((page) => asPath(page) === path)
  const touched = allTouched.filter((page) => !isNew(page.path))
  if (newPages.length && allTouched.length && !touched.length)
    return {
      kind: 'skip',
      why: `only new pages with no original (${newPages.join(', ')})`,
    }
  // a frontend change filed with no `Pages:` line (the plan was filed before
  // the project was a clone) is held to the pages whose files it touched;
  // only one that touched none is refused
  if (!touched.length && clone && frontend && !declared.length)
    return {
      kind: 'refuse',
      message: `${label} is a frontend change of a site rebuilt from an original, it names no pages (no \`Pages:\` line in its body) and it touched no page or route file${base ? ` since ${base}` : ' in HEAD'}, so nothing holds it to the original and it cannot be finished. If it builds pages, commit their route files and run done again (the pages it touched are compared with the original); if it builds none, ask with \`pikku changes ask\`.`,
    }
  if (!touched.length && clone && declared.length)
    return {
      kind: 'refuse',
      message: `${label} names pages (${declared.join(', ')}), and no frontend page was found under ${workspaceRoot} to compare them on.`,
    }
  // a change that edits an importer runs it, through the compare of one page of the original
  const importerTouched = files.some((file) => IMPORTER_FILE.test(file))
  if (!touched.length && builder && clone && importerTouched) {
    const site = sites[0]
    const app = pages[0]?.app
    if (site?.shots[0] && app) {
      const out = defaultCompareDir(workspaceRoot, app)
      const path = join(out, 'report.json')
      rmSync(path, { force: true })
      const { output } = await compare({
        cwd: configDir,
        cli,
        env,
        reference: site.dir,
        app,
        ids: [site.shots[0].id],
        out,
        afterStart: referenceImporters(top),
      })
      let report: Report | null = null
      try {
        report = JSON.parse(readFileSync(path, 'utf8'))
      } catch {}
      if (!report)
        return {
          kind: 'refuse',
          message: `${label} changes an importer, and the compare that runs it wrote no report.\n\n${output.trim().split('\n').slice(-20).join('\n')}`,
        }
      const importer = importerFailure(report, label)
      if (importer) return { kind: 'refuse', message: importer }
    }
  }
  if (!touched.length)
    return {
      kind: 'skip',
      why: `no page file touched${base ? ` since ${base}` : ' in HEAD'}`,
    }
  const problem = clone ? referenceProblem(top, sites) : null
  if (problem)
    return {
      kind: 'refuse',
      message: `${label} touched pages of a site rebuilt from an original (${touched.map((p) => p.path).join(', ')}), and it is done only when they are compared with a capture of the original.\n${problem}\nThen build the pages from that capture: its <page>.json, its style.json colours and fonts, and its pictures. Compare, commit, and run done again.`,
    }

  // where pages compare writes (artifacts/compare/<app>), and where it
  // wrote before (.pikku/pages/compare/<app>); the newest report wins
  const reportPaths = (app: string) => [
    ...new Set([
      join(defaultCompareDir(workspaceRoot, app), 'report.json'),
      join(defaultCompareDir(top, app), 'report.json'),
      join(
        configDir,
        '.pikku',
        'pages',
        'compare',
        basename(app),
        'report.json'
      ),
    ]),
  ]
  // a builder's done runs the compare itself; what it wrote is all it reads
  const ran = new Map<string, { path: string; report: Report } | null>()
  const latestReport = (
    app: string
  ): { path: string; report: Report } | null => {
    if (builder) return ran.get(app) ?? null
    let best: { path: string; report: Report } | null = null
    for (const path of reportPaths(app)) {
      try {
        const report: Report = JSON.parse(readFileSync(path, 'utf8'))
        if (
          !best ||
          (report.generatedAt ?? '') > (best.report.generatedAt ?? '')
        )
          best = { path, report }
      } catch {}
    }
    return best
  }
  const reportPath = (app: string) =>
    latestReport(app)?.path ?? reportPaths(app)[0]!
  const readReport = (app: string): Report | null =>
    latestReport(app)?.report ?? null
  // the site the app's report was made against, else the first
  const siteFor = (app: string): Site => {
    if (builder) return sites[0]!
    const ref = readReport(app)?.reference
    return (ref && sites.find((s) => s.name === basename(ref))) || sites[0]!
  }

  type Need = { app: string; site: Site; shot: ReferenceShot; page: AppPage }
  const needs: Need[] = []
  touched.forEach((page, i) => {
    const site = siteFor(page.app)
    for (const shot of site.shots) {
      const route = routeFor(shot.id, site.map)
      if (
        declared.length
          ? asPath(route) === declared[i]
          : routeExists(route, [page.path])
      )
        needs.push({ app: page.app, site, shot, page })
    }
  })
  const unmatched = declared.filter(
    (path, i) => !needs.some((n) => n.page === touched[i])
  )
  if (clone && unmatched.length) {
    const ids = [
      ...new Set(sites.flatMap((s) => s.shots.map((shot) => shot.id))),
    ]
    return {
      kind: 'refuse',
      message: `${label} names pages that have no screenshot in the capture of the original: ${unmatched.join(', ')}. Each page a clone change names is compared with the original, so it has to be a page of the original. The capture has: ${ids.map((id) => asPath(routeFor(id, sites[0]?.map))).join(', ')}. If a page is missing from the capture, capture it (pikku ui pages capture <url> --page <path> --out <reference>); if the change names the wrong path, ask with \`pikku changes ask\`.`,
    }
  }
  if (!needs.length)
    return {
      kind: 'skip',
      why: `the touched pages (${touched.map((p) => p.path).join(', ')}) have no reference screenshot`,
    }
  const pageList = [...new Set(needs.map((n) => n.page.path))]

  const head = (await git(['rev-parse', 'HEAD'])).trim()
  const rel = (p: string) => {
    const r = relative(cwd, p)
    return r && !r.startsWith('..') ? r : p
  }
  const apps = [...new Set(needs.map((n) => n.app))]
  const multipleApps = new Set(pages.map((p) => p.app)).size > 1
  const lines: string[] = []
  const commands: string[] = []
  let failing = false

  for (const app of apps) {
    const appNeeds = needs.filter((n) => n.app === app)
    const site = appNeeds[0]!.site
    const ids = [...new Set(appNeeds.map((n) => n.shot.id))]
    if (builder) {
      const out = defaultCompareDir(workspaceRoot, app)
      const path = join(out, 'report.json')
      // only what this run writes is read: a report already there goes first
      rmSync(path, { force: true })
      const started = new Date().toISOString()
      const { output } = await compare({
        cwd: configDir,
        cli,
        env,
        reference: site.dir,
        app,
        ids,
        out,
        afterStart: referenceImporters(top),
      })
      let report: Report | null = null
      try {
        report = JSON.parse(readFileSync(path, 'utf8'))
      } catch {}
      const at = report?.generatedAt ?? ''
      if (!report || at < started || at > new Date().toISOString()) {
        const tail = output
          .trim()
          .split('\n')
          .filter((line) => !/^\s+at /.test(line))
          .slice(-20)
          .join('\n')
        return {
          kind: 'refuse',
          message: `${label}: done ran \`pikku ui pages compare\` for ${ids.join(', ')} and it wrote no report, so the pages cannot be judged. Fix what it says below, commit, and run done again.\n\n${tail}`,
        }
      }
      const importer = importerFailure(report, label)
      if (importer) return { kind: 'refuse', message: importer }
      ran.set(app, { path, report })
    }
    const report = readReport(app)
    const where = rel(reportPath(app))
    const reportDir = dirname(reportPath(app))
    commands.push(
      `pikku ui pages compare --reference ${rel(site.dir)}${multipleApps ? ` --app ${app}` : ''} --page ${ids.join(',')}`
    )
    if (!report) {
      failing = true
      lines.push(`There is no compare report yet (${where}).`)
      lines.push(
        `Pages to compare: ${appNeeds.map((n) => `${n.shot.id} @${n.shot.width}`).join(', ')}.`
      )
      continue
    }
    const fresh = report.gitSha === head && report.dirty === false
    if (!fresh) {
      failing = true
      lines.push(
        report.gitSha === head
          ? `The compare report ${where} was taken at HEAD (${shortSha(head)}) but with uncommitted changes in ${app}, so it does not show what was committed. Commit, then compare again.`
          : `The compare report ${where} is stale: it was taken at ${shortSha(report.gitSha)}${report.generatedAt ? ` (${report.generatedAt})` : ''}, and HEAD is ${shortSha(head)}. Compare again after the last commit. Its old numbers:`
      )
    }
    const rows = report.rows ?? []
    const over: Array<{ need: Need; row: CompareRow }> = []
    const missing: Need[] = []
    const errors: Array<{ need: Need; row: CompareRow }> = []
    const absent: Need[] = []
    for (const need of appNeeds) {
      const row = rows.find(
        (r) => r.id === need.shot.id && r.width === need.shot.width
      )
      if (!row) absent.push(need)
      else if (row.status === 'missing') missing.push(need)
      else if (row.status === 'error') errors.push({ need, row })
      else if ((row.changedPercent ?? 100) > threshold) over.push({ need, row })
    }
    over.sort((a, b) => b.row.changedPercent! - a.row.changedPercent!)
    if (over.length || missing.length || errors.length || absent.length)
      failing = true
    if (over.length) {
      lines.push(`Over the ${threshold}% limit, worst first:`)
      for (const { need, row } of over) {
        lines.push(
          `  ${need.shot.id} @${row.width} (${row.path}): ${row.changedPercent}% of pixels differ, height ${row.ourHeight} px vs ${row.referenceHeight} px in the original. Diff: ${rel(join(reportDir, `${need.shot.id}-${row.width}.diff.png`))}`
        )
        // what to change, without opening the image
        for (const style of (row.styles ?? []).slice(0, 4))
          lines.push(`      style  ${style.text}`)
      }
    }
    for (const need of missing)
      lines.push(
        `  MISSING ${need.shot.id} @${need.shot.width}: the compare found no page at ${routeFor(need.shot.id, site.map)}.`
      )
    for (const { need, row } of errors)
      lines.push(
        `  ERROR ${need.shot.id} @${need.shot.width}: ${row.error ?? 'the page could not be photographed'}.`
      )
    if (absent.length)
      lines.push(
        `No report entry for: ${absent.map((n) => `${n.shot.id} @${n.shot.width}`).join(', ')}.`
      )
  }

  if (!failing) return { kind: 'pass', pages: pageList }
  const message = [
    `${label} touched pages that have a reference screenshot (${pageList.join(', ')}), so it is done only when they look like the original: every page at every width within ${threshold}% changed pixels, compared at HEAD.`,
    ...lines,
    `Run: ${commands.join('  and  ')}`,
    'Then open each diff image: the original on the left, red where pixels differ in the middle, ours on the right. Fix what differs, commit, compare again, then run done again.',
    'Fix the style lines first: they say what differs without opening an image. Then open the diff image of the worst page.',
  ].join('\n')
  return { kind: 'refuse', message }
}

/** Throws the refusal; otherwise says how the gate passed. */
export async function refuseUntilPagesCompared(
  input: PageGateInput
): Promise<PageGateOutcome> {
  const outcome = await checkPageGate(input)
  if (outcome.kind === 'refuse')
    throw new CloudPreconditionError(outcome.message)
  return outcome
}
