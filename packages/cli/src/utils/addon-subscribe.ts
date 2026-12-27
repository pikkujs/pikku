import type { FunctionsMeta } from '@pikku/core/services'
import { resolveFunctionMeta } from '@pikku/inspector'

/**
 * Whether `ns:fn` names an addon's `pikkuSubscribeFunc`. Nothing may call one
 * by name, so it is in no RPC map: `ref()` and `FlattenedRPCMap` have no type
 * for it, and the generators that lean on them ask here first.
 */
export const isAddonSubscribe = (
  addonFunctions: Record<string, FunctionsMeta> | undefined,
  pikkuFuncId: string
): boolean =>
  pikkuFuncId.includes(':') &&
  !!resolveFunctionMeta(
    { functions: { meta: {} }, addonFunctions: addonFunctions ?? {} },
    pikkuFuncId
  )?.subscribe
