import { pikkuState } from '../../pikku-state.js'
import type { PikkuAttentionFunc } from './attention-func.types.js'

/**
 * Registers an attention func under its widget id. It only registers: the
 * project's `scaffold.attention` generates the one timer that refreshes them
 * all. Called by generated code.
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
  // The runtime (the generated calls and timer) reads one registry, so an
  // addon's funcs land beside the app's.
  const funcs = pikkuState(null, 'attention', 'funcs')
  if (funcs.has(widget)) {
    throw new Error(`Attention func already exists: ${widget}`)
  }
  funcs.set(widget, attention)
  pikkuState(null, 'attention', 'meta')[widget] = meta
}

/** Every registered attention func, keyed by widget id. */
export const getAttentionFuncs = () => pikkuState(null, 'attention', 'funcs')

/** The CLI-generated metadata for every attention func, keyed by widget id. */
export const getAttentionFuncsMeta = () => pikkuState(null, 'attention', 'meta')
