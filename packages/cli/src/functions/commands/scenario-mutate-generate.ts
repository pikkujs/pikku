/**
 * Mutants come from StrykerJS's instrumenter, which only reads source text and
 * says where each change goes. Running them is this command's own job.
 */
import { readFile } from 'node:fs/promises'
import { relative, resolve } from 'node:path'
import { glob } from 'tinyglobby'

import { DEFAULT_SKIP_LINE, type Mutant } from './scenario-mutate-core.js'

const silent = () => {}
const disabled = () => false

export interface GeneratedMutants {
  mutants: Mutant[]
  /** Each mutated file as it read when its mutants were generated. */
  sources: Map<string, string>
}

export const generateMutants = async (
  rootDir: string,
  patterns: string[],
  excludedMutations: string[]
): Promise<GeneratedMutants> => {
  const files = (
    await glob(patterns, {
      cwd: rootDir,
      absolute: true,
      ignore: ['**/node_modules/**', '**/.pikku/**', '**/*.d.ts'],
    })
  ).sort()
  const sources = new Map<string, string>()
  const mutants: Mutant[] = []
  if (files.length === 0) return { mutants, sources }

  const inputs = await Promise.all(
    files.map(async (name) => ({
      name,
      content: await readFile(name, 'utf8'),
      mutate: true,
    }))
  )
  // Loaded here so that no other command pays for Babel.
  const { Instrumenter } = await import('@stryker-mutator/instrumenter')
  const instrumenter = new Instrumenter({
    isTraceEnabled: disabled,
    isDebugEnabled: disabled,
    isInfoEnabled: disabled,
    isWarnEnabled: disabled,
    isErrorEnabled: disabled,
    isFatalEnabled: disabled,
    trace: silent,
    debug: silent,
    info: silent,
    warn: silent,
    error: silent,
    fatal: silent,
  })
  const result = await instrumenter.instrument(inputs, {
    plugins: null,
    excludedMutations,
    ignorers: [],
  })

  const lines = new Map<string, string[]>()
  const relativeName = (name: string) =>
    relative(rootDir, resolve(rootDir, name)).replace(/\\/g, '/')
  for (const { name, content } of inputs) {
    sources.set(relativeName(name), content)
    lines.set(relativeName(name), content.split('\n'))
  }
  for (const generated of result.mutants) {
    // Excluded mutators and `// Stryker disable` comments.
    if (generated.status === 'Ignored') continue
    const file = relativeName(generated.fileName)
    // The instrumenter counts lines and columns from 0.
    const { start, end } = generated.location
    const line = start.line + 1
    if (DEFAULT_SKIP_LINE.test(lines.get(file)![start.line] ?? '')) continue
    mutants.push({
      file,
      mutator: generated.mutatorName,
      line,
      location: {
        start: { line, column: start.column + 1 },
        end: { line: end.line + 1, column: end.column + 1 },
      },
      replacement: generated.replacement,
    })
  }
  return { mutants, sources }
}
