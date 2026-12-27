/** How attention checks run. Every field is optional in `config.attention`. */
export type AttentionConfig = {
  /**
   * The most one check on the timer may take, in milliseconds, whatever `every`
   * says. A func that declares its own `timeout` uses that instead.
   */
  checkMaxTimeoutMs: number
  /** How many checks the timer runs at once. */
  refreshConcurrency: number
}

/** The core defaults for `config.attention`, used when nothing sets a value. */
const attentionDefaults: Readonly<AttentionConfig> = {
  checkMaxTimeoutMs: 5 * 60 * 1000,
  refreshConcurrency: 4,
}

/** The variable that overrides each config value. */
const attentionVariables: Readonly<Record<keyof AttentionConfig, string>> = {
  checkMaxTimeoutMs: 'ATTENTION_CHECK_TIMEOUT_MS',
  refreshConcurrency: 'ATTENTION_REFRESH_CONCURRENCY',
}

/** The smallest value each setting accepts; anything below falls to the next layer. */
const MINIMUM: Record<keyof AttentionConfig, number> = {
  checkMaxTimeoutMs: 1,
  refreshConcurrency: 1,
}

/** The largest value each setting accepts; anything above falls to the next layer. */
const MAXIMUM: Record<keyof AttentionConfig, number> = {
  checkMaxTimeoutMs: 2_147_483_647,
  refreshConcurrency: 64,
}

/**
 * The attention settings in force. Each value is read from its Pikku variable
 * (`ATTENTION_CHECK_TIMEOUT_MS`,
 * `ATTENTION_REFRESH_CONCURRENCY`), then from
 * `config.attention`, then from the core default. A value that is not a number
 * in range (a blank variable counts as unset) falls through to the next.
 */
export const attentionSettings = async (
  services: any
): Promise<AttentionConfig> => {
  const fromConfig: Partial<AttentionConfig> = services?.config?.attention ?? {}
  const settings = { ...attentionDefaults }
  for (const key of Object.keys(settings) as (keyof AttentionConfig)[]) {
    let variable: unknown
    try {
      variable = await services?.variables?.get(attentionVariables[key])
    } catch {
      // An unreadable store counts as unset.
    }
    // Only numbers and numeric text: `true` would otherwise read as 1.
    const candidates = [
      typeof variable === 'number' ||
      (typeof variable === 'string' && variable.trim() !== '')
        ? Number(variable)
        : undefined,
      fromConfig[key],
    ]
    for (const candidate of candidates) {
      if (
        typeof candidate === 'number' &&
        Number.isFinite(candidate) &&
        candidate >= MINIMUM[key] &&
        candidate <= MAXIMUM[key]
      ) {
        settings[key] = Math.floor(candidate)
        break
      }
    }
  }
  return settings
}
