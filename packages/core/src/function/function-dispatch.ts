import { parseVersionedId } from '../version.js'
import type { FunctionRuntimeMeta } from './function-meta.types.js'

type DispatchPlan = {
  id: string
  packageName: string | null
  spanAttributes: Record<string, string | number>
  services: 'singletons' | 'app' | 'addon'
}

const plans = new WeakMap<FunctionRuntimeMeta, DispatchPlan>()

export const functionDispatch = (
  meta: FunctionRuntimeMeta,
  name: string,
  packageName: string | null
): DispatchPlan => {
  const id = meta.pikkuFuncId ?? name
  const cached = plans.get(meta)
  if (
    cached?.id === id &&
    cached.packageName === packageName &&
    (cached.services === 'singletons') === !!meta.singletonServicesOnly
  ) {
    return cached
  }
  const { version } = parseVersionedId(id)
  const spanAttributes: DispatchPlan['spanAttributes'] = {
    'pikku.function.id': id,
  }
  if (version !== null) spanAttributes['pikku.function.version'] = version
  if (packageName) spanAttributes['pikku.package'] = packageName
  const plan: DispatchPlan = {
    id,
    packageName,
    spanAttributes,
    services: meta.singletonServicesOnly
      ? 'singletons'
      : packageName
        ? 'addon'
        : 'app',
  }
  plans.set(meta, plan)
  return plan
}
