import type { InspectorState } from '@pikku/inspector'
import type { PikkuCLIConfig } from '../../../../types/config.js'

type ExtensionState = Pick<
  InspectorState,
  'agents' | 'workflows' | 'harness' | 'studio'
>

/**
 * Where an addon has to run. `embedded`: inside an app, sharing its database.
 * `sealed`: on its own, never inside an app. Undefined leaves it to whoever
 * installs it.
 */
export type AddonExtension = 'embedded' | 'sealed'

const named = (what: string, names: string[]): string[] =>
  names.length > 0 ? [`${what} (${names.sort().join(', ')})`] : []

/** More than a connection, and still able to run on its own. What an agent may do there, `planSealedConnector` checks. */
const ownParts = ({ agents, harness }: ExtensionState): string[] => [
  ...named('agents', Object.keys(agents.agentsMeta)),
  ...named('harnesses', Object.keys(harness?.harnessesMeta ?? {})),
]

/** What this addon ships that needs an app around it: only an app has the database, workflows and screens. */
const appParts = (state: ExtensionState, tables: string[]): string[] => {
  const { studio, harness } = state
  return [
    ...named('tables', [...tables]),
    ...named('gate agents', Object.keys(harness?.gateAgentsMeta ?? {})),
    // A scenario is a workflow in the inspected state, and only tests the addon.
    ...named(
      'workflows',
      Object.entries(state.workflows.meta)
        .filter(([, workflow]) => !workflow.scenario)
        .map(([name]) => name)
    ),
    ...(studio?.screens.length ||
    studio?.arrangedScreens?.length ||
    studio?.widgets?.length ||
    studio?.things?.length
      ? ['Studio screens']
      : []),
  ]
}

/**
 * What this addon ships that a connection may not: everything beyond passing a
 * call on to an outside service. Functions, secrets, variables, contracts,
 * triggers and webhook sources are what a connection is made of, and so are the
 * messaging and trigger setups `definePlugin` takes.
 */
export const extensionParts = (
  state: ExtensionState,
  tables: string[]
): string[] => [...appParts(state, tables), ...ownParts(state)]

export const extensionOf = (
  addon: PikkuCLIConfig['addon']
): AddonExtension | undefined => {
  const extension: unknown =
    typeof addon === 'object' ? addon.extension : undefined
  return extension === 'embedded' || extension === 'sealed'
    ? extension
    : undefined
}

/** What is wrong with where this addon says it runs, or undefined when nothing is. */
export const extensionProblem = (
  addon: PikkuCLIConfig['addon'],
  state: ExtensionState,
  tables: string[]
): string | undefined => {
  const said: unknown = typeof addon === 'object' ? addon.extension : undefined
  const extension = extensionOf(addon)
  if (said !== undefined && !extension) {
    return `addon.extension is ${JSON.stringify(said)}. Use "embedded" when it has to run inside an app and share its database (what true was), "sealed" when it has to run on its own, or leave it out.`
  }
  if (extension === 'embedded') return undefined
  if (extension === 'sealed') {
    const parts = appParts(state, tables)
    return parts.length === 0
      ? undefined
      : `This addon says it runs sealed, but ships ${parts.join(', ')}, which a sealed addon cannot have yet. Take them out, or set "extension": "embedded".`
  }
  const parts = extensionParts(state, tables)
  if (parts.length === 0) return undefined
  const choice =
    appParts(state, tables).length === 0
      ? '"extension": "sealed" when it runs on its own, or "embedded" when it runs inside an app'
      : '"extension": "embedded"'
  return (
    `This addon ships ${parts.join(', ')}, so it is more than a connection. ` +
    (addon === true
      ? `Replace "addon": true with a block in pikku.config.json that has ${choice}.`
      : `Set ${choice}, in the "addon" block of pikku.config.json.`)
  )
}
