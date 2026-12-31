/**
 * Per-unit filtered codegen for the deploy pipeline.
 *
 * For each deployment unit, runs `pikku all` with --names and --outDir
 * flags to produce a separate .pikku/ directory containing only the
 * registrations needed by that unit.
 *
 * Uses --stateInput to avoid re-inspecting the codebase for each unit.
 */

import { execFile } from 'node:child_process'
import { writeFile, mkdir, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { promisify } from 'node:util'

import type { InspectorState } from '@pikku/inspector'
import { serializeInspectorState } from '@pikku/inspector'
import type { DeploymentManifest, DeploymentUnit } from '@pikku/deploy'
import { toSafeKebab } from '../analyzer/analyzer.js'
import { renderContentBucketsFile } from '../../utils/content-buckets.js'
import {
  currentCliInvocation,
  type CliInvocation,
} from '../../utils/cli-invocation.js'

const execFileAsync = promisify(execFile)

const TIMEOUT_ENV = 'PIKKU_CODEGEN_TIMEOUT_MS'

/** How long a filtered pass may take: 60 seconds, unless PIKKU_CODEGEN_TIMEOUT_MS says otherwise (a slow computer). */
const codegenTimeoutMs = (): number => {
  // eslint-disable-next-line node/no-process-env -- a limit for the machine the CLI runs on, not project config
  const ms = Number(process.env[TIMEOUT_ENV])
  return Number.isInteger(ms) && ms > 0 ? ms : 60_000
}

function fetchRoutes(unit: DeploymentUnit) {
  return unit.handlers.flatMap((handler) =>
    handler.type === 'fetch' ? handler.routes : []
  )
}

export interface PerUnitCodegenOptions {
  /** Root directory of the project (where pikku.config.json lives) */
  projectDir: string
  /** The deployment manifest with all units */
  manifest: DeploymentManifest
  /** The full (unfiltered) inspector state */
  inspectorState: InspectorState
  /** Base output directory for deploy artifacts (defaults to <projectDir>/.deploy) */
  deployDir?: string
  /** Path to pikku binary (auto-resolved if not provided) */
  pikkuBin?: string
  /** Called for each unit as it starts/completes */
  onProgress?: (
    unitName: string,
    status: 'start' | 'done' | 'error',
    error?: string
  ) => void
  /**
   * Filter names added to every unit's own. A merged server unit has role
   * 'function', so the agent, MCP and channel names of the units folded into it
   * are not derivable from the unit itself.
   */
  extraFilterNames?: string[]
  /** Resolve unit output directory (defaults to <deployDir>/<unit-name>) */
  resolveUnitDir?: (unit: DeploymentUnit, baseDeployDir: string) => string
  /**
   * Whether the deploy pipeline emits per-step workflow queues. When `false`
   * the per-unit codegen filter does NOT include `wf-orchestrator-*` /
   * `wf-step-*` queue names — they don't exist in the manifest, and pulling
   * them through codegen would force the workflow runtime to register queue
   * meta the provider doesn't actually use. Defaults to `true`.
   */
  workflowQueues?: boolean
  /** Pass `--lazy-addons`, so each unit's bootstrap exports `loadAddons()`. */
  lazyAddons?: boolean
}

export interface PerUnitCodegenResult {
  /** Map of unit name -> path to the unit's .pikku directory */
  unitPikkuDirs: Map<string, string>
  /** Units that failed codegen */
  errors: Array<{ unitName: string; error: string }>
}

/** The CLI to re-execute: the script given, or this CLI. */
export const resolvePikkuCli = (pikkuBin?: string): CliInvocation =>
  pikkuBin
    ? { command: process.execPath, args: [pikkuBin] }
    : currentCliInvocation()

/**
 * Re-executes `pikku all` as a child that writes a filtered tree elsewhere.
 * PIKKU_DEPLOY_CODEGEN keeps the child from rewriting the developer's
 * scaffold sources or looping into further child runs. A pass over one of the
 * package a root finds in its workspace (the main package or an addon) is the developer's own run, so
 * it sets neither the deploy flag nor the time limit.
 */
export async function runPikkuAllChild(
  pikku: CliInvocation,
  projectDir: string,
  args: string[],
  options: {
    command?: 'all' | 'bootstrap'
    deployCodegen?: boolean
    timeoutMs?: number
    env?: Record<string, string>
  } = {}
): Promise<void> {
  const {
    command = 'all',
    deployCodegen = true,
    timeoutMs = codegenTimeoutMs(),
    env = {},
  } = options
  try {
    await execFileAsync(pikku.command, [...pikku.args, command, ...args], {
      cwd: projectDir,
      timeout: timeoutMs,
      maxBuffer: 64 * 1024 * 1024,
      env: {
        // eslint-disable-next-line node/no-process-env -- the process environment is handed on as-is (child process or injectable env default)
        ...process.env,
        ...env,
        // Prevent recursive deploy or watch behavior
        ...(deployCodegen && { PIKKU_DEPLOY_CODEGEN: '1' }),
      },
    })
  } catch (error) {
    // Only the time limit kills the child without a code of its own.
    const { killed, code } = error as { killed?: boolean; code?: unknown }
    if (timeoutMs > 0 && killed && code === null) {
      throw new Error(
        `pikku ${command} did not finish within ${timeoutMs / 1000}s. Set ${TIMEOUT_ENV} to allow longer.`,
        { cause: error }
      )
    }
    throw error
  }
}

export interface BackendCodegenOptions {
  /** Directory holding pikku.config.json. */
  projectDir: string
  /** Backends to build, by their key in `backends`. */
  backends: string[]
  /** The full (unfiltered) inspector state. */
  inspectorState: InspectorState
  /** Defaults to `<projectDir>/.pikku/backends`. */
  outRoot?: string
  pikkuBin?: string
  /** Each backend's `content.buckets`; a backend missing here has none. */
  contentBuckets?: Record<string, string[]>
  onProgress?: (
    backend: string,
    status: 'start' | 'done' | 'error',
    error?: string
  ) => void
}

/**
 * One filtered pass per backend, each to `<outRoot>/<name>/`.
 *
 * Each child loads the backend's `filter` from config (`--backend <name>`) and
 * the shared unfiltered state once (`--stateInput`), so nothing is re-inspected.
 */
export async function generateBackendCodegen(
  options: BackendCodegenOptions
): Promise<{
  backendDirs: Map<string, string>
  errors: Array<{ backend: string; error: string }>
}> {
  const { projectDir, backends, inspectorState, onProgress } = options
  const outRoot = options.outRoot ?? join(projectDir, '.pikku', 'backends')
  const pikku = resolvePikkuCli(options.pikkuBin)
  const backendDirs = new Map<string, string>()
  const errors: Array<{ backend: string; error: string }> = []
  if (backends.length === 0) return { backendDirs, errors }

  const stateFilePath = join(
    projectDir,
    '.tmp',
    `pikku-state-${randomBytes(8).toString('hex')}.json`
  )
  try {
    await mkdir(dirname(stateFilePath), { recursive: true })
    await writeFile(
      stateFilePath,
      JSON.stringify(serializeInspectorState(inspectorState)),
      'utf-8'
    )
    for (const name of backends) {
      onProgress?.(name, 'start')
      const dir = join(outRoot, name)
      try {
        await mkdir(dir, { recursive: true })
        await runPikkuAllChild(pikku, projectDir, [
          `--backend=${name}`,
          `--stateInput=${stateFilePath}`,
          `--outDir=${dir}`,
          '--force-relative-imports',
          '--silent',
        ])
        await writeFile(
          join(dir, 'content-buckets.gen.ts'),
          renderContentBucketsFile(options.contentBuckets?.[name] ?? []),
          'utf-8'
        )
        backendDirs.set(name, dir)
        onProgress?.(name, 'done')
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        errors.push({ backend: name, error: message })
        onProgress?.(name, 'error', message)
      }
    }
  } finally {
    await rm(stateFilePath, { force: true }).catch(() => {})
  }
  return { backendDirs, errors }
}

/**
 * Collect the full set of filter names for a deployment unit.
 *
 * The --names filter matches against different identifier types depending
 * on the metadata being filtered (function names, agent names, channel
 * names, etc.).  For a unit to get its complete metadata, we need to
 * include both the function IDs and any wiring-level names (e.g. agent
 * names, channel names) that reference those functions.
 */
export function collectFilterNames(
  unit: DeploymentUnit,
  manifest: DeploymentManifest,
  inspectorState: InspectorState,
  workflowQueues: boolean
): string[] {
  const names = new Set<string>(unit.functionIds)

  // Include catch-all scaffold routes based on unit contents
  const functionsMeta = inspectorState.functions.meta
  const routes = fetchRoutes(unit)
  const hasExposed =
    unit.functionIds.some((id) => functionsMeta[id]?.expose) ||
    routes.some(
      (route) =>
        route.route.includes('/rpc/') && !route.route.includes('/mesh/rpc/')
    )
  const hasMesh =
    unit.functionIds.some((id) => functionsMeta[id]?.remote) ||
    routes.some((route) => route.route.includes('/mesh/rpc/'))

  if (hasExposed) {
    // Include the RPC catch-all scaffold function + route
    names.add('rpcCaller')
    names.add('/rpc/:rpcName')
    names.add('http:post:/rpc/:rpcName')
  }
  if (hasMesh) {
    // Include the mesh RPC scaffold function + route
    names.add('meshRPCHandler')
    names.add('/mesh/rpc/:rpcName')
    names.add('http:post:/mesh/rpc/:rpcName')
  }

  switch (unit.role) {
    case 'agent': {
      const agentDef = manifest.agents.find((a) => a.unitName === unit.name)
      if (agentDef) {
        names.add(agentDef.name)
        // Include agent catch-all routes
        names.add('agentCaller')
        names.add('agentStreamCaller')
        names.add('agentApproveCaller')
        names.add('agentResumeCaller')
        names.add('getAgentThreads')
        names.add('getAgentThreadMessages')
        names.add('getAgentThreadRuns')
        names.add('deleteAgentThread')
        // Include RPC catch-all for agent tool dispatch
        names.add('/rpc/:rpcName')
        for (const id of agentDef.toolFunctionIds) names.add(id)
      }
      break
    }
    case 'mcp': {
      for (const mcp of manifest.mcpEndpoints) {
        if (mcp.unitName === unit.name) {
          for (const id of mcp.toolFunctionIds) names.add(id)
          for (const id of mcp.resourceFunctionIds) names.add(id)
          for (const id of mcp.promptFunctionIds) names.add(id)
        }
      }
      break
    }
    case 'channel': {
      const channelDef = manifest.channels.find((c) => c.unitName === unit.name)
      if (channelDef) {
        names.add(channelDef.name)
        for (const id of channelDef.functionIds) names.add(id)
      }
      // A CLI channel is a whole program's transport, not a set of commands.
      //
      // `wireCLI` generates this channel and tags it ['cli', <program>]. Its
      // own wirings are the per-command ones plus `__help` and `__raw`, and
      // those two resolve against `CLIMeta.programs[<program>]` rather than
      // against a wiring — so without the program the channel connects, serves
      // a named command, and answers `__help` with "Program not found".
      //
      // CLI programs are filtered by COMMAND name (see the inspector's
      // filter-inspector-state), and a command name matches nothing in the set
      // above, so every command is dropped and the empty program with it. The
      // program's commands are what has to be asked for.
      if (unit.tags.includes('cli')) {
        const programs = inspectorState.cli?.meta?.programs ?? {}
        for (const tag of unit.tags) {
          const programMeta = programs[tag]
          if (!programMeta) continue
          names.add(tag)
          for (const commandName of Object.keys(programMeta.commands ?? {})) {
            names.add(commandName)
          }
        }
      }
      break
    }
    case 'function': {
      // For function units, include queue/scheduler names from handlers
      for (const handler of unit.handlers) {
        if (handler.type === 'queue') names.add(handler.queueName)
        if (handler.type === 'scheduled') names.add(handler.taskName)
      }
      // `runAgent(...)` / `rpc.agent.run(...)` look the agent up in the
      // in-process registry, so a function that calls one needs the agent's
      // wiring — and its tools — bundled into its OWN unit, not just into
      // the agent gateway unit.
      for (const agentName of unit.invokedAgents ?? []) {
        names.add(agentName)
        const agentDef = manifest.agents.find((a) => a.name === agentName)
        for (const id of agentDef?.toolFunctionIds ?? []) names.add(id)
        names.add('/rpc/:rpcName')
      }
      // Function units with workflow-state capability (workflow-starter,
      // workflow-runner, workflow-status-checker) call rpc.startWorkflow
      // and look workflows up by name in the registry. The registry is
      // populated when the user's `pikkuFlow(...)` calls execute
      // at module load — so the per-unit bootstrap needs the workflow
      // wirings file. We only pull in the workflow NAME (graph structure
      // only — nodes reference step functions by string ID), not the step
      // function bodies; those stay in their own per-step units and are
      // reached via queue dispatch at runtime.
      // A unit given `startedWorkflows` has workflow-state only to start
      // those, so it gets their meta (below) rather than every workflow.
      const usesWorkflowState =
        !unit.startedWorkflows &&
        unit.services.some((s) => s.capability === 'workflow-state')
      if (usesWorkflowState) {
        for (const wf of manifest.workflows) {
          names.add(wf.name)
          // Include orchestrator + per-step queue NAMES so queue meta gets
          // emitted into this unit. The runtime needs these in
          // `pikkuState('queue', 'meta')` to map a step's rpcName to its
          // dedicated queue (otherwise it falls back to the shared
          // 'pikku-workflow-step-worker' queue which doesn't exist in
          // per-unit deploys). Names only — no function bodies bundled.
          // Skipped when the provider doesn't use workflow queues — its
          // workflow runtime dispatches steps natively.
          if (workflowQueues) {
            names.add(`wf-orchestrator-${toSafeKebab(wf.name)}`)
            for (const step of wf.steps) {
              if (step.functionId) {
                names.add(`wf-step-${toSafeKebab(step.functionId)}`)
              }
            }
          }
        }
      }
      break
    }
    case 'workflow': {
      const wfDef = manifest.workflows.find(
        (w) => w.orchestratorUnit === unit.name
      )
      if (wfDef) {
        names.add(wfDef.pikkuFuncId)
        names.add(wfDef.name)
        // Include workflow scaffold functions + catch-all routes
        names.add('workflowStarter')
        names.add('workflowRunner')
        names.add('workflowStatusChecker')
        names.add('workflowStatusStream')
        names.add('/workflow/:workflowName/start')
        names.add('/workflow/:workflowName/run')
        names.add('/workflow/:workflowName/status/:runId')
        names.add('/workflow/:workflowName/status/:runId/stream')
        names.add('http:post:/workflow/:workflowName/start')
        names.add('http:post:/workflow/:workflowName/run')
        names.add('http:get:/workflow/:workflowName/status/:runId')
        names.add('http:get:/workflow/:workflowName/status/:runId/stream')
        // Queue names for orchestrator and step workers — only when the
        // provider's workflow runtime fans out via queues.
        if (workflowQueues) {
          names.add(`wf-orchestrator-${toSafeKebab(wfDef.name)}`)
        }
        for (const step of wfDef.steps) {
          if (step.functionId) {
            names.add(step.functionId)
            if (workflowQueues) {
              names.add(`wf-step-${toSafeKebab(step.functionId)}`)
            }
          }
        }
      }
      break
    }
    default:
      break
  }

  // Workflows this unit only starts. With workflow queues the start is queued
  // and needs only the meta, which comes through `--workflowMeta` (see
  // collectWorkflowMetaNames) together with the orchestrator queue's meta.
  // Naming the orchestrator queue here would keep its worker, and with it the
  // whole workflow. Without queues the start runs inline and needs everything.
  if (!workflowQueues) {
    for (const name of unit.startedWorkflows ?? []) names.add(name)
  }

  return [...names]
}

/**
 * Workflows whose meta — not registration — a unit needs: the ones it only
 * starts, when the start is queued. `rpc.startWorkflow` then creates the run
 * from the meta and the workflow's orchestrator unit runs it, so bundling the
 * workflow function (and everything it imports) here would be dead weight.
 */
export function collectWorkflowMetaNames(
  unit: DeploymentUnit,
  workflowQueues: boolean
): string[] {
  return workflowQueues ? [...(unit.startedWorkflows ?? [])] : []
}

/**
 * Runs filtered codegen for each deployment unit.
 *
 * For each unit:
 * 1. Calls `pikku all --stateInput=<state-file> --names=<func-ids> --outDir=<unit-dir/.pikku> --silent`
 * 2. This produces pikku-bootstrap.gen.ts (and all other codegen) filtered to only that unit's functions
 *
 * The inspector state is saved once to a temp file and reused across all units.
 */
export async function generatePerUnitCodegen(
  options: PerUnitCodegenOptions
): Promise<PerUnitCodegenResult> {
  const { projectDir, manifest, inspectorState, onProgress } = options
  const workflowQueues = options.workflowQueues ?? true

  const baseDir = options.deployDir ?? join(projectDir, '.deploy')
  const pikku = resolvePikkuCli(options.pikkuBin)

  const unitPikkuDirs = new Map<string, string>()
  const errors: Array<{ unitName: string; error: string }> = []

  // Create a temp file for the serialized inspector state
  const stateFileName = `pikku-state-${randomBytes(8).toString('hex')}.json`
  const stateFilePath = join(projectDir, '.tmp', stateFileName)

  try {
    // Serialize and write the inspector state once
    const serialized = serializeInspectorState(inspectorState)
    await mkdir(dirname(stateFilePath), { recursive: true })
    await writeFile(stateFilePath, JSON.stringify(serialized), 'utf-8')

    // Generate codegen for each unit
    for (const unit of manifest.units) {
      const filterNames = [
        ...new Set([
          ...collectFilterNames(unit, manifest, inspectorState, workflowQueues),
          ...(options.extraFilterNames ?? []),
        ]),
      ]

      if (filterNames.length === 0) {
        errors.push({
          unitName: unit.name,
          error: 'Unit has no function IDs — skipping codegen',
        })
        continue
      }

      onProgress?.(unit.name, 'start')

      const unitDir = options.resolveUnitDir
        ? options.resolveUnitDir(unit, baseDir)
        : join(baseDir, unit.name)
      const unitPikkuDir = join(unitDir, '.pikku')
      await mkdir(unitDir, { recursive: true })

      const namesArg = filterNames.join(',')
      const workflowMetaNames = collectWorkflowMetaNames(unit, workflowQueues)

      try {
        await runPikkuAllChild(pikku, projectDir, [
          `--stateInput=${stateFilePath}`,
          `--names=${namesArg}`,
          ...(workflowMetaNames.length > 0
            ? [`--workflowMeta=${workflowMetaNames.join(',')}`]
            : []),
          `--outDir=${unitPikkuDir}`,
          '--force-relative-imports',
          ...(options.lazyAddons ? ['--lazy-addons'] : []),
          '--silent',
        ])

        unitPikkuDirs.set(unit.name, unitPikkuDir)
        onProgress?.(unit.name, 'done')
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        errors.push({ unitName: unit.name, error: message })
        onProgress?.(unit.name, 'error', message)
      }
    }
  } finally {
    // Clean up the temp state file
    try {
      await rm(stateFilePath, { force: true })
    } catch {
      // Ignore cleanup errors
    }
  }

  return { unitPikkuDirs, errors }
}
