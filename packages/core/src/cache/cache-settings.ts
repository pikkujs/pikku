import { readEnvVariable } from '../env.js'
import { pikkuState } from '../pikku-state.js'

type CacheSettingName = 'maxEntries' | 'sweepIntervalMs'

const variableNames: Record<CacheSettingName, string> = {
  maxEntries: 'PIKKU_CACHE_MAX_ENTRIES',
  sweepIntervalMs: 'PIKKU_CACHE_SWEEP_INTERVAL_MS',
}

/**
 * A cache setting: the variable if it is set to a positive number, else
 * `config` (the registered app config when none is given), else `undefined`
 * for the caller's own default.
 */
export const cacheSetting = (
  name: CacheSettingName,
  config?: { [K in CacheSettingName]?: number }
): number | undefined => {
  const fromVariable = Number(readEnvVariable(variableNames[name]))
  if (fromVariable > 0) return fromVariable
  return (config ??
    pikkuState(null, 'package', 'singletonServices')?.config?.cache)?.[name]
}
