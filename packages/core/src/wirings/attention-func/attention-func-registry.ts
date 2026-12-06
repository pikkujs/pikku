import { pikkuState } from '../../pikku-state.js'
import { wireScheduler } from '../scheduler/scheduler-runner.js'
import {
  attentionTaskOptions,
  refreshWatchedAttention,
} from './attention-func-run.js'
import type { PikkuAttentionFunc } from './attention-func.types.js'

const registerTaskMeta = (name: string) => {
  pikkuState(null, 'function', 'meta')[name] = {
    name,
    pikkuFuncId: name,
    sessionless: true,
    permissions: [],
    functionType: 'helper',
    inputSchemaName: null,
    outputSchemaName: null,
  } as never
}

/**
 * Registers an attention func under its widget id: the scheduled task that
 * refreshes it. The check runs as plain function calls, never as a workflow.
 * Called by generated code.
 *
 * Skipped with a warning when the CLI recorded no metadata (attention funcs
 * must be declared in a `*.attention.ts` file).
 *
 * @throws Error when a func for the same widget is already registered.
 * @internal
 */
export const addAttentionFunc = (
  widget: string,
  attention: PikkuAttentionFunc<any>,
  packageName: string | null = null
) => {
  const meta = pikkuState(packageName, 'attention', 'meta')[widget]
  if (!meta) {
    console.warn(
      `[pikku] Skipping attention func '${widget}' — metadata not found. Attention funcs must be declared in a *.attention.ts file.`
    )
    return
  }
  // The runtime (admin RPCs, schedule) reads one registry, so an
  // addon's funcs land beside the app's.
  const funcs = pikkuState(null, 'attention', 'funcs')
  if (funcs.has(widget)) {
    throw new Error(`Attention func already exists: ${widget}`)
  }
  funcs.set(widget, attention)
  pikkuState(null, 'attention', 'meta')[widget] = meta

  const task = `attention.${widget}.refresh`
  pikkuState(null, 'scheduler', 'meta')[task] = {
    name: task,
    pikkuFuncId: task,
    schedule: meta.schedule,
  } as never
  registerTaskMeta(task)
  wireScheduler({
    name: task,
    schedule: meta.schedule,
    ...attentionTaskOptions(attention),
    func: {
      func: async (services: any, _data: unknown, wire: any) => {
        await refreshWatchedAttention(services, wire, widget)
      },
    },
  } as never)
}

/** Every registered attention func, keyed by widget id. */
export const getAttentionFuncs = () => pikkuState(null, 'attention', 'funcs')

/** The CLI-generated metadata for every attention func, keyed by widget id. */
export const getAttentionFuncsMeta = () => pikkuState(null, 'attention', 'meta')
