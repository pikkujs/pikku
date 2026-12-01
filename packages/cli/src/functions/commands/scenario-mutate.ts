import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'

import { pikkuSessionlessFunc } from '#pikku/function'
import {
  currentCliInvocation,
  currentRuntimeInvocation,
} from '../../utils/cli-invocation.js'
import { dim } from '../../utils/output.js'
import {
  classifyScenarioRun,
  groupSurvivors,
  meetsMinScore,
  pickMutants,
  scoreMutants,
  spliceMutant,
  type InconclusiveStage,
  type Mutant,
  type MutantResult,
  type MutationScore,
} from './scenario-mutate-core.js'
import { generateMutants } from './scenario-mutate-generate.js'
import {
  createProcesses,
  type ProcessRun,
} from './scenario-mutate-processes.js'
import { createSourceGuard } from './scenario-mutate-source.js'

export interface ScenarioMutateReport extends MutationScore {
  environment: string
  flows: string[]
  minScore: number | null
  passed: boolean
  survivors: Record<
    string,
    { line: number; mutator: string; replacement: string }[]
  >
  inconclusiveByStage: Partial<Record<InconclusiveStage, number>>
  /** With `--list`: the mutants a run would try. None of them were run. */
  listed?: Mutant[]
}

const MINUTE = 60_000

/** The exit code a shell reports for a process ended by each of these. */
const SIGNALS = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 } as const

/** The project's own compiler, from the nearest `node_modules` that has one. */
const findTsc = (rootDir: string): string | undefined => {
  for (let dir = resolve(rootDir); ; dir = dirname(dir)) {
    const packageDir = join(dir, 'node_modules', 'typescript')
    const manifest = join(packageDir, 'package.json')
    if (existsSync(manifest)) {
      const { bin } = JSON.parse(readFileSync(manifest, 'utf8'))
      return bin?.tsc ? join(packageDir, bin.tsc) : undefined
    }
    if (dirname(dir) === dir) return undefined
  }
}

export const scenarioMutate = pikkuSessionlessFunc<
  {
    environment: string
    files: string
    flows?: string
    perFile?: number
    maxMutants?: number
    minScore?: number
    minMutants?: number
    exclude?: string
    timeout?: number
    apiUrl?: string
    list?: boolean
  },
  ScenarioMutateReport
>({
  func: async (
    { logger, config },
    {
      environment,
      files,
      flows,
      perFile = 12,
      maxMutants,
      minScore,
      minMutants = 1,
      exclude = 'StringLiteral,ArrayDeclaration',
      timeout = 10,
      apiUrl,
      list = false,
    }
  ) => {
    if (!flows && !list) {
      throw new Error(
        '--flows is required: name the scenario(s) that must catch the mutants.'
      )
    }
    const rootDir = config.rootDir
    const tsconfig = relative(rootDir, config.tsconfig) || 'tsconfig.json'
    const stageTimeout = timeout * MINUTE
    const split = (value: string) =>
      value
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean)
    const flowList = split(flows ?? '')

    const guard = createSourceGuard(rootDir)
    // Listing changes nothing, so it does not take the project.
    if (!list) guard.claim()
    try {
      // Before anything reads the source: an earlier run may have left a mutant.
      const recovered = guard.recover()
      if (recovered)
        logger.warn(
          `An earlier run stopped with a mutant in ${recovered}. The original is back.`
        )

      const generated = await generateMutants(
        rootDir,
        split(files),
        split(exclude)
      )
      let mutants = pickMutants(generated.mutants, perFile)
      if (maxMutants !== undefined) mutants = mutants.slice(0, maxMutants)
      if (mutants.length === 0) {
        throw new Error(
          `No mutants were generated from --files ${files}. Check the globs match source files under ${rootDir} that contain behaviour (schemas, imports and config lines are skipped).`
        )
      }
      const report = (results: MutantResult[]) => {
        const score = scoreMutants(results)
        const passed =
          minScore === undefined || list
            ? true
            : score.killed + score.survived >= minMutants &&
              meetsMinScore(score, minScore)
        const inconclusiveByStage: ScenarioMutateReport['inconclusiveByStage'] =
          {}
        for (const result of results)
          if (result.stage)
            inconclusiveByStage[result.stage] =
              (inconclusiveByStage[result.stage] ?? 0) + 1
        return {
          ...score,
          environment,
          flows: flowList,
          minScore: minScore ?? null,
          passed,
          survivors: groupSurvivors(results),
          inconclusiveByStage,
        }
      }
      if (list) return { ...report([]), listed: mutants }

      const cli = currentCliInvocation()
      const cliArgs = (args: string[]) => [
        ...cli.args,
        ...args,
        // Absolute: the children run in the project root, not where this was run.
        ...(config.configFile ? ['--config', resolve(config.configFile)] : []),
      ]
      const processes = createProcesses()
      const runCli = (args: string[]) =>
        processes.run(cli.command, cliArgs(args), {
          cwd: rootDir,
          timeoutMs: stageTimeout,
        })
      // The verdict is read from the lines kept for it, not the bounded tail.
      const verdictOf = (run: ProcessRun) =>
        classifyScenarioRun({
          code: run.code,
          output: run.report,
          timedOut: run.timedOut,
        })
      const tscBin = findTsc(rootDir)
      const runtime = currentRuntimeInvocation()
      // The real compiler: `pikku scenario run --tsc-summary` does not fail on type errors.
      const runTsc = (bin: string) =>
        processes.run(
          runtime.command,
          [...runtime.args, bin, '--noEmit', '-p', tsconfig],
          { cwd: rootDir, env: runtime.env, timeoutMs: stageTimeout }
        )

      // Set once a mutant has been in the source, so `.pikku` may be its output.
      let mutated = false
      let stopping = false
      const onSignal = (signal: NodeJS.Signals) => {
        if (stopping) return
        stopping = true
        processes.killAll()
        try {
          guard.restore()
          if (mutated) {
            const regenerated = spawnSync(cli.command, cliArgs(['all']), {
              cwd: rootDir,
              stdio: 'ignore',
              timeout: stageTimeout,
            })
            if (regenerated.status !== 0)
              process.stderr.write(
                "`pikku all` failed after the interrupt, so .pikku may still hold a mutant's output. Run it again before using the project.\n"
              )
          }
        } catch (error) {
          process.stderr.write(`${(error as Error).message}\n`)
        }
        guard.release()
        processes.dispose()
        process.exit(SIGNALS[signal as keyof typeof SIGNALS])
      }
      // After a hangup the terminal is gone, and a failed write must not end the
      // process before the source is back.
      const ignore = () => {}
      process.stdout.on('error', ignore)
      process.stderr.on('error', ignore)
      // From here on, children run in their own process groups, which a terminal's
      // signals do not reach.
      for (const signal of Object.keys(SIGNALS)) process.on(signal, onSignal)

      const results: MutantResult[] = []
      try {
        const scenarioArgs = [
          'scenario',
          'run',
          environment,
          '--flows',
          flowList.join(','),
          // The server has to be started per mutant: one that is already running
          // serves the code it booted with.
          '--spawn',
          ...(apiUrl ? ['--apiUrl', apiUrl] : []),
        ]

        logger.info(`Checking ${flows} passes on the unmutated code…`)
        const clean = await runCli(['all'])
        if (clean.code !== 0)
          throw new Error(
            `Codegen fails on the unmutated project, so no mutant can be judged:\n${clean.output.slice(-2000)}`
          )
        const cleanRun = await runCli(scenarioArgs)
        const cleanVerdict = verdictOf(cleanRun)
        if (cleanVerdict !== 'survived')
          throw new Error(
            (cleanVerdict === 'killed'
              ? `${flows} fails on the unmutated code: every mutant would count as killed. Fix the scenario first.`
              : `${flows} did not run on the unmutated code (${cleanVerdict}): no mutant can be judged.`) +
              `\n${cleanRun.output.slice(-2000)}`
          )
        // After codegen, so that a stale or missing `.pikku` does not fail the
        // baseline and switch type-checking off for the whole run.
        const baseline = tscBin ? await runTsc(tscBin) : undefined
        if (baseline?.timedOut) throw new Error('The baseline tsc timed out.')
        const typeCheck = baseline?.code === 0
        if (!typeCheck)
          logger.warn(
            'Mutants are not type-checked, so one that does not compile is run anyway: ' +
              (baseline
                ? `the unmutated project does not pass tsc.\n${baseline.output.slice(-2000)}`
                : 'typescript is not installed in the project.')
          )

        logger.info(`Running ${mutants.length} mutants against ${flows}`)

        const judge = async (mutant: Mutant): Promise<MutantResult> => {
          const base = {
            file: mutant.file,
            mutator: mutant.mutator,
            line: mutant.line,
            replacement: mutant.replacement,
          }
          const inconclusive = (stage: InconclusiveStage): MutantResult => ({
            ...base,
            outcome: 'inconclusive',
            stage,
          })
          const original = generated.sources.get(mutant.file)!
          try {
            guard.apply(
              mutant.file,
              original,
              spliceMutant(original, mutant.location, mutant.replacement)
            )
            mutated = true
            const codegen = await runCli(['all'])
            if (codegen.timedOut) return inconclusive('timeout')
            if (codegen.code !== 0) return inconclusive('codegen')
            if (typeCheck) {
              const tsc = await runTsc(tscBin!)
              if (tsc.timedOut) return inconclusive('timeout')
              if (tsc.code !== 0) return inconclusive('tsc')
            }
            const verdict = verdictOf(await runCli(scenarioArgs))
            return verdict === 'killed' || verdict === 'survived'
              ? { ...base, outcome: verdict }
              : inconclusive(verdict)
          } finally {
            guard.restore()
          }
        }

        for (const [index, mutant] of mutants.entries()) {
          const result = await judge(mutant)
          results.push(result)
          logger.info(
            `[${index + 1}/${mutants.length}] ${mutant.file}:${mutant.line} ${mutant.mutator} → ${result.outcome}${result.stage ? ` (${result.stage})` : ''}`
          )
        }
      } finally {
        try {
          // The last mutant's generated code is still on disk; put the clean one back.
          if (mutated && (await runCli(['all'])).code !== 0)
            logger.warn(
              "`pikku all` failed after the run, so .pikku may still hold a mutant's output. Run it again before using the project."
            )
        } finally {
          for (const signal of Object.keys(SIGNALS))
            process.off(signal, onSignal)
          process.stdout.off('error', ignore)
          process.stderr.off('error', ignore)
          processes.dispose()
        }
      }

      const finished = report(results)
      if (!finished.passed) process.exitCode = 1
      return finished
    } finally {
      if (!list) guard.release()
    }
  },
})

export const renderScenarioMutate = (
  _services: unknown,
  report: ScenarioMutateReport
): void => {
  if (report.listed) {
    console.log(
      report.listed
        .map(
          ({ file, line, mutator, replacement }) =>
            `${file}:${line}  ${mutator} ${dim(`→ ${replacement.slice(0, 60)}`)}`
        )
        .join('\n')
    )
    return
  }
  const lines = [
    report.score === null
      ? 'Mutation score  not measured — no mutant ran to a verdict'
      : `Mutation score  ${report.score}%  (${report.killed} killed, ${report.survived} survived, ${report.inconclusive} inconclusive)`,
  ]
  const stages = Object.entries(report.inconclusiveByStage)
  if (stages.length)
    lines.push(
      dim(
        `  inconclusive: ${stages.map(([stage, n]) => `${stage} ${n}`).join(', ')}`
      )
    )
  for (const [file, survivors] of Object.entries(report.survivors)) {
    lines.push(file)
    for (const { line, mutator, replacement } of survivors)
      lines.push(
        `  ${file}:${line}  ${mutator} ${dim(`→ ${replacement.slice(0, 60)}`)}`
      )
  }
  if (report.minScore !== null)
    lines.push(
      report.passed
        ? `Gate  passed (min ${report.minScore}%)`
        : `Gate  FAILED (min ${report.minScore}%)`
    )
  console.log(lines.join('\n'))
}
