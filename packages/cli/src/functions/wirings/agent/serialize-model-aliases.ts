/**
 * Bakes the `models` alias table into pikku state. Generated rather than read
 * at runtime: a deployed unit never sees pikku.config.json.
 */
export const serializeModelAliases = (
  models: Record<string, string> | undefined,
  addonName: string | null,
  aliases: string[] = []
): string => {
  const packageArg = addonName ? `'${addonName}'` : 'null'
  const table = JSON.stringify(models ?? {}, null, 2)
  const union = [...aliases]
    .sort()
    .map((alias) => JSON.stringify(alias))
    .join(' | ')
  return `import { pikkuState } from '@pikku/core/state'

/** The model names accepted by agents in this package. */
export type ModelAlias = ${union || 'string'}

pikkuState(${packageArg}, 'agent', 'modelAliases', ${table})
`
}
