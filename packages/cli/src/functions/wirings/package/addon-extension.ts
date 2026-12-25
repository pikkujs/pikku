import type { InspectorState } from '@pikku/inspector'
import type { PikkuCLIConfig } from '../../../../types/config.js'

type ExtensionState = Pick<
  InspectorState,
  'agents' | 'workflows' | 'harness' | 'studio'
>

const named = (what: string, names: string[]): string[] =>
  names.length > 0 ? [`${what} (${names.sort().join(', ')})`] : []

/**
 * What this addon ships that a connection may not: everything that lives in the
 * app rather than passing a call on to an outside service. Functions, secrets,
 * variables, contracts, triggers and webhook sources are what a connection is
 * made of, and so are the messaging and trigger setups `definePlugin` takes.
 */
export const extensionParts = (
  state: ExtensionState,
  tables: string[]
): string[] => {
  const { studio, harness } = state
  return [
    ...named('tables', [...tables]),
    ...named('agents', [
      ...Object.keys(state.agents.agentsMeta),
      ...Object.keys(harness?.gateAgentsMeta ?? {}),
    ]),
    // A scenario is a workflow in the inspected state, and only tests the addon.
    ...named(
      'workflows',
      Object.entries(state.workflows.meta)
        .filter(([, workflow]) => !workflow.scenario)
        .map(([name]) => name)
    ),
    ...named('harnesses', Object.keys(harness?.harnessesMeta ?? {})),
    ...(studio?.screens.length ||
    studio?.arrangedScreens?.length ||
    studio?.widgets?.length ||
    studio?.things?.length
      ? ['Studio screens']
      : []),
  ]
}

export const isExtension = (addon: PikkuCLIConfig['addon']): boolean =>
  typeof addon === 'object' && addon.extension === true

/** Why this addon has to say it is an extension, or undefined when it need not or does. */
export const undeclaredExtension = (
  addon: PikkuCLIConfig['addon'],
  state: ExtensionState,
  tables: string[]
): string | undefined => {
  if (isExtension(addon)) return undefined
  const parts = extensionParts(state, tables)
  if (parts.length === 0) return undefined
  return (
    `This addon ships ${parts.join(', ')}, so it is an extension, not a connection. ` +
    (addon === true
      ? `Replace "addon": true with "addon": { "extension": true } in pikku.config.json.`
      : `Set "extension": true in the "addon" block of pikku.config.json.`)
  )
}
