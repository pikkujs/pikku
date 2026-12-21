import type {
  CoverageService,
  CoverageSnapshot,
  LineHits,
} from './v8-coverage-service.js'

interface IstanbulStatementLocation {
  start: { line: number; column: number }
  end: { line: number; column: number }
}

interface IstanbulFileCoverage {
  path: string
  statementMap: Record<string, IstanbulStatementLocation>
  s: Record<string, number>
  b: Record<string, number[]>
  f: Record<string, number>
}

type IstanbulCoverageGlobal = Record<string, IstanbulFileCoverage>

const getCoverageGlobal = (): IstanbulCoverageGlobal | undefined =>
  (globalThis as { __coverage__?: IstanbulCoverageGlobal }).__coverage__

const encloses = (
  outer: IstanbulStatementLocation,
  inner: IstanbulStatementLocation
): boolean =>
  outer.end.line > inner.end.line ||
  (outer.end.line === inner.end.line && outer.end.column >= inner.end.column)

/**
 * The hits of one line, from the statements that start on it. A statement
 * wrapped around another one there is left out, and the least-run of the rest
 * decides, so `if (!item) throw …` is missed until the throw runs.
 */
const lineHitCount = (
  statements: { location: IstanbulStatementLocation; count: number }[]
): number => {
  const outermostFirst = [...statements].sort(
    (a, b) =>
      a.location.start.column - b.location.start.column ||
      b.location.end.line - a.location.end.line ||
      b.location.end.column - a.location.end.column
  )
  const innermost = outermostFirst.filter((statement, index) => {
    const next = outermostFirst[index + 1]
    return !next || !encloses(statement.location, next.location)
  })
  return Math.min(...innermost.map(({ count }) => count))
}

/** The coverage backend for runtimes without V8 precise coverage, e.g. Bun. */
export class IstanbulCoverageService implements CoverageService {
  async start(): Promise<void> {}

  async takeCoverage(): Promise<
    Extract<CoverageSnapshot, { kind: 'line-hits' }>
  > {
    const coverage = getCoverageGlobal()
    const lineHits: LineHits = new Map()
    for (const file of Object.values(coverage ?? {})) {
      const byLine = new Map<number, Parameters<typeof lineHitCount>[0]>()
      // knowledge: decisions/internals/istanbul-statement-counts-attach-to-the-start-line-only.md
      for (const [id, location] of Object.entries(file.statementMap)) {
        const { line } = location.start
        const statements = byLine.get(line) ?? []
        statements.push({ location, count: file.s[id] ?? 0 })
        byLine.set(line, statements)
      }
      lineHits.set(
        file.path,
        new Map([...byLine].map(([line, found]) => [line, lineHitCount(found)]))
      )
    }
    return { kind: 'line-hits', lineHits }
  }

  async reset(): Promise<void> {
    for (const file of Object.values(getCoverageGlobal() ?? {})) {
      for (const id of Object.keys(file.s)) file.s[id] = 0
      for (const id of Object.keys(file.f)) file.f[id] = 0
      for (const id of Object.keys(file.b)) {
        file.b[id] = file.b[id]!.map(() => 0)
      }
    }
  }

  async stop(): Promise<void> {}
}
