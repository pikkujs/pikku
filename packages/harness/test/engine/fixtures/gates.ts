/** Gates and parsers the engine's tests build their harnesses from. */
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pikkuHarnessGate } from '../../../src/harness.js'
import type { HarnessCliOutput } from '../../../src/harness.types.js'
import type { Finding } from '../../../src/engine/finding.js'

/** The fake CLI's JSON report as findings; output that is not a report throws. */
export const parseReport = ({ stdout }: HarnessCliOutput): Finding[] => {
  const report = JSON.parse(stdout) as {
    diagnostics: { message: string; filename: string }[]
  }
  return report.diagnostics.map(({ message, filename }) => ({
    file: filename,
    severity: 'high',
    message,
  }))
}

/** A tool that only writes: clean when it printed nothing. */
export const parseSilent = ({
  stdout,
  stderr,
}: HarnessCliOutput): Finding[] => {
  if (stdout.trim() || stderr.trim()) throw new Error('unexpected output')
  return []
}

/** Fails every `debugger` line under `src/`. */
export const lintGate = pikkuHarnessGate({
  name: 'lint',
  description: 'Refuses debugger statements',
  failOn: 'high',
  writes: [],
  func: async (_services, _data, { gate }): Promise<Finding[]> => {
    const findings: Finding[] = []
    for (const name of (await readdir(join(gate.worktree, 'src'))).sort()) {
      const lines = (
        await readFile(join(gate.worktree, 'src', name), 'utf8')
      ).split('\n')
      lines.forEach((line, i) => {
        if (line.trim() === 'debugger')
          findings.push({
            file: `src/${name}`,
            line: i + 1,
            severity: 'high',
            rule: 'eslint/no-debugger',
            message: '`debugger` statement is not allowed',
          })
      })
    }
    return findings
  },
})
