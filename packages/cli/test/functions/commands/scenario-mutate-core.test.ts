import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  classifyScenarioRun,
  createReportCollector,
  groupSurvivors,
  meetsMinScore,
  pickMutants,
  scoreMutants,
  spliceMutant,
  type Mutant,
  type MutantResult,
} from '../../../src/functions/commands/scenario-mutate-core.js'

const mutant = (file: string, mutator: string, line: number): Mutant => ({
  file,
  mutator,
  line,
  location: { start: { line, column: 1 }, end: { line, column: 2 } },
  replacement: 'x',
})

describe('spliceMutant', () => {
  test('replaces within one line', () => {
    const out = spliceMutant(
      'a\nreturn a > b\nz',
      {
        start: { line: 2, column: 8 },
        end: { line: 2, column: 15 },
      },
      'a >= b'
    )
    assert.equal(out, 'a\nreturn a >= b\nz')
  })
  test('replaces across lines', () => {
    const out = spliceMutant(
      'if (x) {\n  y()\n}\nend',
      {
        start: { line: 1, column: 8 },
        end: { line: 3, column: 2 },
      },
      '{}'
    )
    assert.equal(out, 'if (x) {}\nend')
  })
  test('first line, no trailing newline', () => {
    assert.equal(
      spliceMutant(
        'a + b',
        { start: { line: 1, column: 1 }, end: { line: 1, column: 6 } },
        'a - b'
      ),
      'a - b'
    )
  })
})

describe('pickMutants', () => {
  test('round-robins mutator types and caps per file', () => {
    const many = [
      ...[1, 2, 3, 4].map((l) => mutant('a.ts', 'Cond', l)),
      mutant('a.ts', 'Arith', 5),
      mutant('a.ts', 'Block', 6),
      mutant('b.ts', 'Cond', 1),
    ]
    const picked = pickMutants(many, 3)
    assert.deepEqual(
      picked.filter((m) => m.file === 'a.ts').map((m) => m.mutator),
      ['Cond', 'Arith', 'Block']
    )
    assert.equal(picked.filter((m) => m.file === 'b.ts').length, 1)
  })
})

describe('classifyScenarioRun', () => {
  test('FAIL line is killed', () => {
    assert.equal(
      classifyScenarioRun({
        code: 1,
        output: 'FAIL x (3ms): boom\n0/1 scenarios passed',
      }),
      'killed'
    )
  })
  test('all passed is survived', () => {
    assert.equal(
      classifyScenarioRun({
        code: 0,
        output: 'PASS x (3ms)\n1/1 scenarios passed against ci',
      }),
      'survived'
    )
  })
  test('nothing reported is setup, or boot if the server died', () => {
    assert.equal(
      classifyScenarioRun({ code: 1, output: 'No scenarios matched.' }),
      'setup'
    )
    assert.equal(
      classifyScenarioRun({ code: 1, output: 'Server exited with 1' }),
      'boot'
    )
  })
  test('a FAIL line is found through colour codes', () => {
    assert.equal(
      classifyScenarioRun({
        code: 1,
        output: '\u001b[31mFAIL x (3ms): boom\u001b[39m\n0/1 scenarios passed',
      }),
      'killed'
    )
  })
  test('a FAIL line survives output far larger than the diagnostic tail', () => {
    const collector = createReportCollector()
    collector.push('FAIL x (3ms): boom\n')
    for (let i = 0; i < 20_000; i++)
      collector.push(`[server] ${'x'.repeat(80)}\n`)
    collector.push('1/2 scenarios passed against ci')
    assert.equal(
      classifyScenarioRun({ code: 1, output: collector.text() }),
      'killed'
    )
  })
  test('the report keeps lines split across chunks and ignores the rest', () => {
    const collector = createReportCollector()
    collector.push('some log\nPA')
    collector.push('SS a (1ms)\nnoise')
    assert.equal(collector.text(), 'PASS a (1ms)\n')
  })
  test('a non-zero exit without a FAIL line is not a kill', () => {
    const passedThenDied = 'PASS x (3ms)\n1/1 scenarios passed against ci'
    assert.equal(
      classifyScenarioRun({ code: 1, output: passedThenDied }),
      'crash'
    )
    assert.equal(
      classifyScenarioRun({ code: null, output: 'PASS x (3ms)' }),
      'crash'
    )
  })
  test('timeout', () => {
    assert.equal(
      classifyScenarioRun({ code: null, output: '', timedOut: true }),
      'timeout'
    )
  })
})

describe('scoring', () => {
  const r = (outcome: MutantResult['outcome'], line = 1): MutantResult => ({
    file: 'a.ts',
    mutator: 'M',
    line,
    replacement: '',
    outcome,
  })
  test('inconclusive counts neither way', () => {
    const s = scoreMutants([
      r('killed'),
      r('killed'),
      r('survived'),
      r('inconclusive'),
    ])
    assert.deepEqual(s, {
      killed: 2,
      survived: 1,
      inconclusive: 1,
      score: 66.7,
    })
  })
  test('rounding neither reports 100% nor passes the gate with a survivor', () => {
    const results = [
      ...Array.from({ length: 2000 }, () => r('killed')),
      r('survived'),
    ]
    const score = scoreMutants(results)
    assert.equal(score.score, 99.9)
    assert.equal(meetsMinScore(score, 100), false)
    assert.equal(meetsMinScore(score, 99.9), true)
  })
  test('the gate fails when nothing was conclusive', () => {
    assert.equal(meetsMinScore({ killed: 0, survived: 0 }, 0), false)
  })
  test('null when nothing conclusive', () => {
    assert.equal(scoreMutants([r('inconclusive')]).score, null)
  })
  test('survivors grouped and ordered', () => {
    const g = groupSurvivors([
      r('survived', 9),
      r('killed', 1),
      r('survived', 3),
    ])
    assert.deepEqual(
      g['a.ts']!.map((s) => s.line),
      [3, 9]
    )
  })
})
