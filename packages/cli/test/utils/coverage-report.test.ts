import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mapLineHitsToReport } from '../../src/utils/coverage-report.js'

const lineHits = new Map([
  [
    '/proj/src/things.function.ts',
    new Map([
      [2, 1],
      [5, 0],
    ]),
  ],
])

const meta = {
  coveredFn: {
    name: 'coveredFn',
    sourceFile: '/proj/src/things.function.ts',
    exportedName: 'coveredFn',
    expose: true,
    description: null,
    bodyStart: 2,
    bodyEnd: 2,
  },
  missedFn: {
    name: 'missedFn',
    sourceFile: '/proj/src/things.function.ts',
    exportedName: 'missedFn',
    expose: true,
    description: null,
    bodyStart: 5,
    bodyEnd: 5,
  },
}

describe('mapLineHitsToReport', () => {
  test('maps line hits onto function body spans', () => {
    const report = mapLineHitsToReport(lineHits, meta as any)
    const covered = report.functions.find((f) => f.name === 'coveredFn')
    const missed = report.functions.find((f) => f.name === 'missedFn')
    assert.ok(covered && missed)
    assert.equal(covered.status, 'covered')
    assert.equal(covered.ratio, 1)
    assert.equal(missed.status, 'uncovered')
    assert.deepEqual(missed.missedLines, [5])
    assert.equal(report.summary.total, 2)
    assert.equal(report.summary.covered, 1)
    assert.equal(report.summary.uncovered, 1)
  })

  test('scenario functions are excluded from the report and summary', () => {
    const report = mapLineHitsToReport(lineHits, {
      ...meta,
      myScenario: {
        name: 'myScenario',
        sourceFile: '/proj/src/journey.scenario.ts',
        exportedName: 'myScenario',
        funcWrapper: 'pikkuScenario',
        bodyStart: 2,
        bodyEnd: 2,
      },
    } as any)
    assert.equal(
      report.functions.find((f) => f.name === 'myScenario'),
      undefined
    )
    assert.equal(report.summary.total, 2)
  })

  test('functions whose source never appears in coverage are unknown', () => {
    const report = mapLineHitsToReport(lineHits, {
      ...meta,
      ghostFn: {
        name: 'ghostFn',
        sourceFile: '/proj/src/ghost.function.ts',
        exportedName: 'ghostFn',
        expose: true,
        description: null,
        bodyStart: 2,
        bodyEnd: 3,
      },
    } as any)
    const ghost = report.functions.find((f) => f.name === 'ghostFn')
    assert.equal(ghost?.status, 'unknown')
  })

  test('cross-file handlers read hits from bodySourceFile, not the wiring file', () => {
    const report = mapLineHitsToReport(lineHits, {
      importedFn: {
        name: 'importedFn',
        sourceFile: '/proj/src/wirings.ts',
        bodySourceFile: '/proj/src/things.function.ts',
        exportedName: 'importedFn',
        expose: true,
        description: null,
        bodyStart: 2,
        bodyEnd: 2,
      },
    } as any)
    const imported = report.functions.find((f) => f.name === 'importedFn')
    assert.equal(imported?.status, 'covered')
    assert.equal(imported?.ratio, 1)
  })
})
