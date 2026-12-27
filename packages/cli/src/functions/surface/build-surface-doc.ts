import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'

import type { SurfaceEntrypoint } from '@pikku/inspector/surface'
import { collectSurface } from '../../inspector-helpers.js'
import { buildSurfaceErrors } from './surface-errors.js'
import {
  ENTRY_POINT_EDITORIAL,
  LEAF_EDITORIAL,
  SURFACE_GUIDES,
  type LeafEditorial,
} from './surface-editorial.js'
import type {
  SurfaceDoc,
  SurfaceDocSymbol,
  SurfaceEntryPoint,
  SurfaceEntryPointId,
  SurfaceLeaf,
  SurfaceOrigin,
  SurfaceStep,
} from './surface-doc.types.js'

/** The specifier an application reaches its generated leaves through. */
export const PIKKU_IMPORTS_SUBPATH = '#pikku/*'

const CORE_PACKAGE_NAME = '@pikku/core'

const STEP_ORDER: SurfaceStep[] = [
  'create a function',
  'enhance it',
  'wire it up',
  'guard it',
  'orchestrate it',
  'test it',
]

export class MissingSurfaceEditorialError extends Error {
  constructor(entryPoint: SurfaceEntryPointId, leaves: string[]) {
    super(
      `The ${entryPoint} surface has ${leaves.length} leaf${
        leaves.length === 1 ? '' : 'es'
      } with no editorial entry: ${leaves.join(', ')}. Add ${
        leaves.length === 1 ? 'it' : 'them'
      } to LEAF_EDITORIAL in src/functions/surface/surface-editorial.ts.`
    )
    this.name = 'MissingSurfaceEditorialError'
  }
}

export class UnknownGuideSnippetError extends Error {
  constructor(names: string[]) {
    super(
      `A guide names snippets no template declares: ${names.join(', ')}. Wrap the code in "// @snippet start <name>" / "// @snippet end <name>".`
    )
    this.name = 'UnknownGuideSnippetError'
  }
}

type PackageJson = { name?: string; exports?: Record<string, unknown> }

const readPackageJson = (path: string): PackageJson | null => {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as PackageJson
  } catch {
    return null
  }
}

const nearestPackage = (
  file: string
): { dir: string; packageJson: PackageJson } | null => {
  let directory = dirname(file)
  for (;;) {
    const candidate = join(directory, 'package.json')
    if (existsSync(candidate)) {
      const packageJson = readPackageJson(candidate)
      if (packageJson?.name) return { dir: directory, packageJson }
    }
    const parent = dirname(directory)
    if (parent === directory) return null
    directory = parent
  }
}

const isInside = (parent: string, child: string): boolean => {
  const rel = relative(parent, child)
  return rel.length > 0 && !rel.startsWith('..') && !rel.startsWith(sep)
}

/**
 * Which `@pikku/core` subpath a declaration sits behind. The declaring file is
 * usually deeper than the entry the leaf re-exported — `wireHTTP` is declared in
 * `src/wirings/http/http-runner.ts`, not in the `./http` entry — so the longest
 * declared subpath that prefixes the path wins, and the package root is the
 * answer when none does.
 */
const coreSubpathOf = (
  packageDir: string,
  packageJson: PackageJson,
  file: string
): string => {
  const declared = new Set(
    Object.keys(packageJson.exports ?? {}).filter(
      (key) => key.startsWith('./') && !key.includes('*')
    )
  )
  const segments = relative(packageDir, file)
    .split(sep)
    .filter((segment) => segment !== 'src' && segment !== 'dist')
  // Wirings live one directory down from the subpath that publishes them.
  const meaningful = segments[0] === 'wirings' ? segments.slice(1) : segments
  for (let length = Math.min(meaningful.length, 2); length > 0; length--) {
    const candidate = `./${meaningful.slice(0, length).join('/')}`
    if (declared.has(candidate)) return candidate
  }
  return '.'
}

const originOf = (
  declaredIn: string | null,
  generatedRoot: string | null
): SurfaceOrigin => {
  if (!declaredIn) return { via: 'generated' }
  if (generatedRoot && isInside(generatedRoot, declaredIn)) {
    return { via: 'generated' }
  }
  const owner = nearestPackage(declaredIn)
  if (!owner) return { via: 'generated' }
  const packageName = owner.packageJson.name!
  if (packageName === CORE_PACKAGE_NAME) {
    return {
      via: 'core',
      subpath: coreSubpathOf(owner.dir, owner.packageJson, declaredIn),
    }
  }
  return { via: 'package', packageName }
}

const toDocSymbols = (
  entrypoint: SurfaceEntrypoint,
  generatedRoot: string | null
): SurfaceDocSymbol[] =>
  [...entrypoint.symbols]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((symbol) => ({
      name: symbol.name,
      kind: symbol.kind,
      origin: originOf(symbol.declaredIn, generatedRoot),
      ...(symbol.summary ? { summary: symbol.summary } : {}),
      ...(symbol.docs ? { docs: symbol.docs } : {}),
      ...(symbol.deprecated
        ? { deprecated: symbol.deprecatedReason ?? 'Deprecated' }
        : {}),
      ...(symbol.signature ? { signature: symbol.signature } : {}),
      ...(symbol.members?.length ? { members: symbol.members } : {}),
      ...(symbol.examples?.length ? { examples: symbol.examples } : {}),
      ...(symbol.status !== undefined ? { status: symbol.status } : {}),
    }))

const byStepThenName = (a: SurfaceLeaf, b: SurfaceLeaf): number =>
  STEP_ORDER.indexOf(a.step) - STEP_ORDER.indexOf(b.step) ||
  a.name.localeCompare(b.name)

const leafNameOf = (subpath: string): string =>
  subpath
    .replace(/^#pikku\//, '')
    .replace(/^\.\//, '')
    // An addon's whole tree roots under `addon/`, so the prefix locates a leaf
    // rather than naming one — `#pikku/addon/http` is the http leaf as an addon
    // reaches it. The application's install leaf is bare `addon` and stays.
    .replace(/^addon\/(?=.)/, '')

/**
 * A backend's pass writes its own copy of every leaf under `#pikku/backends/<name>/`,
 * and its SDKs under `#pikku/sdk/`. The `#pikku/*` import pattern matches across
 * slashes, so those copies show up as entrypoints; the surface describes the
 * shared leaves an application imports, not each backend's duplicate.
 */
export const isPerBackendCopy = (subpath: string): boolean =>
  /^#pikku\/(backends|sdk)\//.test(subpath)

const toLeaves = (
  entryPoint: SurfaceEntryPointId,
  entrypoints: SurfaceEntrypoint[],
  editorial: (name: string) => LeafEditorial | undefined,
  generatedRoot: string | null
): SurfaceLeaf[] => {
  const leaves: SurfaceLeaf[] = []
  const missing: string[] = []

  for (const entrypoint of entrypoints) {
    if (isPerBackendCopy(entrypoint.subpath)) continue
    const name = leafNameOf(entrypoint.subpath)
    const copy = editorial(entrypoint.subpath)
    if (!copy) {
      missing.push(name)
      continue
    }
    leaves.push({
      specifier: entrypoint.specifier,
      name,
      step: copy.step,
      summary: copy.summary,
      skill: copy.skill,
      symbols: toDocSymbols(entrypoint, generatedRoot),
    })
  }

  if (missing.length > 0) {
    throw new MissingSurfaceEditorialError(entryPoint, missing.sort())
  }

  return leaves.sort(byStepThenName)
}

/**
 * A generated project — an application or an addon — whose `.pikku` tree has
 * been written and whose package.json maps `#pikku/*` onto it.
 */
export type SurfaceProject = {
  projectDir: string
  /** The generated tree, so a symbol declared inside it reads as `generated`. */
  outDir?: string
}

export type BuildSurfaceDocOptions = {
  /** The `@pikku/cli` version the doc describes. */
  version: string
  app: SurfaceProject
  addon: SurfaceProject
  /** The `@pikku/react` package: no `.pikku` barrel leads to it, so it is surveyed itself. */
  frontend?: string
  /** `@pikku/core`, for the exports no generated barrel re-exports. */
  core?: string
  /** Named regions an `@example snippet: <name>` resolves against. */
  snippets?: Map<string, string>
}

const projectEntryPoint = async (
  id: 'app' | 'addon',
  project: SurfaceProject,
  snippets: Map<string, string> | undefined
): Promise<SurfaceEntryPoint> => {
  const projectDir = resolve(project.projectDir)
  const generatedRoot = resolve(project.outDir ?? join(projectDir, '.pikku'))
  const entrypoints = await collectSurface(projectDir, {
    importsSubpath: PIKKU_IMPORTS_SUBPATH,
    snippets,
  })
  return {
    id,
    ...ENTRY_POINT_EDITORIAL[id],
    specifierBase: '#pikku',
    leaves: toLeaves(
      id,
      entrypoints,
      (subpath) => LEAF_EDITORIAL[leafNameOf(subpath)],
      generatedRoot
    ),
  }
}

const resolveGuideSnippets = (
  snippets: Map<string, string>
): Record<string, string> => {
  const names = SURFACE_GUIDES.flatMap((guide) =>
    (guide.snippets ?? []).map(({ name }) => name)
  )
  const unknown = names.filter((name) => !snippets.has(name))
  if (unknown.length > 0) throw new UnknownGuideSnippetError(unknown)
  return Object.fromEntries(names.map((name) => [name, snippets.get(name)!]))
}

/**
 * Exports reached by package name rather than through a `.pikku` barrel. A
 * barrel re-export would tie generated code to the core version it was built
 * against, so they are read off the package instead and each lists exactly what
 * belongs on the page.
 */
const CORE_DOORS: Array<{ name: string; subpath: string; only: string[] }> = [
  {
    name: 'graph',
    subpath: './graph',
    only: [
      'defineGraph',
      'GraphNode',
      'GraphRelation',
      'TemporalGraphRelation',
      'GraphNodeRemoval',
      'GraphService',
      'TemporalGraphStore',
      'GraphRelationKey',
      'GraphNodeKey',
    ],
  },
  {
    name: 'time-series',
    subpath: './time-series',
    only: [
      'defineTimeSeries',
      'Series',
      'SeriesReader',
      'TimeSeriesObservation',
      'TimeSeriesReader',
      'TimeSeriesService',
    ],
  },
  { name: 'wire', subpath: './types', only: ['PikkuWire'] },
  {
    name: 'telemetry',
    subpath: './trace',
    only: ['NOOP_TRACER'],
  },
  { name: 'plugin', subpath: './addon', only: ['definePlugin'] },
  {
    name: 'webhook',
    subpath: './webhook',
    only: ['defineOutgoingWebhook', 'TypedWebhookService'],
  },
  {
    name: 'email',
    subpath: './services',
    only: ['EmailService', 'SendEmailResult', 'EmailAttachment'],
  },
  { name: 'eventhub', subpath: './channel', only: ['EventHubPublisher'] },
  {
    name: 'content',
    subpath: './services',
    only: [
      'ContentService',
      'ContentVisibility',
      'GetUploadURLArgs',
      'UploadURLResult',
      'GetDownloadURLArgs',
      'SignContentKeyArgs',
      'SignURLArgs',
      'BucketKeyArgs',
      'WriteFileArgs',
      'CopyFileArgs',
    ],
  },
]

const packageLeaf = async (
  packageDir: string,
  name: string,
  subpath: string,
  only: string[] | undefined,
  snippets: Map<string, string> | undefined
): Promise<SurfaceLeaf> => {
  const entrypoints = await collectSurface(resolve(packageDir), {
    subpaths: [subpath],
    snippets,
    ownMembers: true,
  })
  const [leaf] = toLeaves('app', entrypoints, () => LEAF_EDITORIAL[name], null)
  if (!leaf) throw new MissingSurfaceEditorialError('app', [name])
  return {
    ...leaf,
    name,
    symbols: leaf.symbols.filter(
      (symbol) => !only || only.includes(symbol.name)
    ),
  }
}

/**
 * An example names a snippet rather than restating it, and both entrypoints
 * resolve against the same map — the regions come from one running application
 * (`templates/online-shop`), not from whichever template happened to hold them.
 */
export const buildSurfaceDoc = async ({
  version,
  app,
  addon,
  frontend,
  core,
  snippets,
}: BuildSurfaceDocOptions): Promise<SurfaceDoc> => {
  const appEntryPoint = await projectEntryPoint('app', app, snippets)
  return {
    version,
    errors: buildSurfaceErrors(),
    entryPoints: [
      {
        ...appEntryPoint,
        leaves: [
          ...appEntryPoint.leaves,
          ...(frontend
            ? [await packageLeaf(frontend, 'react', '.', undefined, snippets)]
            : []),
          ...(core
            ? await Promise.all(
                CORE_DOORS.map(({ name, subpath, only }) =>
                  packageLeaf(core, name, subpath, only, snippets)
                )
              )
            : []),
        ].sort(byStepThenName),
      },
      await projectEntryPoint('addon', addon, snippets),
    ],
    ...(snippets ? { guideSnippets: resolveGuideSnippets(snippets) } : {}),
  }
}
