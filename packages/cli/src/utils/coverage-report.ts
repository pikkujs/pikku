import type {
  CoverageFunctionMeta,
  FunctionCoverageEntry,
  FunctionCoverageReport,
} from '@pikku/core/services'

export function mapLineHitsToReport(
  lineHits: Map<string, Map<number, number>>,
  functionsMeta: Record<string, CoverageFunctionMeta>
): FunctionCoverageReport {
  const functions: FunctionCoverageEntry[] = Object.values(functionsMeta)
    .filter(
      (m) =>
        m.sourceFile &&
        !m.sourceFile.endsWith('.gen.ts') &&
        m.funcWrapper !== 'pikkuScenario'
    )
    .map((m) => {
      const hits = lineHits.get(m.bodySourceFile ?? m.sourceFile)
      const covered: number[] = []
      const missed: number[] = []
      if (hits && m.bodyStart !== undefined && m.bodyEnd !== undefined) {
        for (const [line, count] of hits) {
          if (line < m.bodyStart || line > m.bodyEnd) continue
          if (count > 0) covered.push(line)
          else missed.push(line)
        }
      }
      const total = covered.length + missed.length
      const ratio = total ? covered.length / total : 0
      const status =
        total === 0
          ? ('unknown' as const)
          : covered.length === 0
            ? ('uncovered' as const)
            : missed.length === 0
              ? ('covered' as const)
              : ('partial' as const)
      return {
        name: m.name,
        sourceFile: m.sourceFile,
        exposed: m.expose !== false,
        description: m.description ?? null,
        coveredLines: covered.length,
        totalLines: total,
        missedLines: missed.sort((a, b) => a - b),
        ratio: Number(ratio.toFixed(3)),
        status,
      }
    })
    .sort((a, b) => a.ratio - b.ratio || a.name.localeCompare(b.name))

  const summary = {
    total: functions.length,
    covered: 0,
    partial: 0,
    uncovered: 0,
    unknown: 0,
    overallRatio: 0,
  }
  for (const f of functions) summary[f.status]++
  summary.overallRatio = functions.length
    ? Number(
        (functions.reduce((a, f) => a + f.ratio, 0) / functions.length).toFixed(
          3
        )
      )
    : 0

  return {
    generatedAt: new Date().toISOString(),
    summary,
    functions,
  }
}
