import type { InspectorState } from '@pikku/inspector'
import { getFileImportRelativePath } from '../../../utils/file-import-path.js'

type State = Pick<InspectorState, 'namedServices'> & {
  messaging?: InspectorState['messaging']
  serviceAggregation: Pick<
    InspectorState['serviceAggregation'],
    'usedFunctions'
  >
}
const registries = ['graph', 'messaging', 'timeSeries'] as const
const graphMethods = ['connect', 'disconnect', 'has', 'related']
const timeSeriesMethods = [
  'latest',
  'at',
  'range',
  'aggregate',
  'record',
  'remove',
  'removeScope',
]
/** Registries whose declarations bind to the one service the host supplies. */
const boundMethods = {
  graph: graphMethods,
  timeSeries: timeSeriesMethods,
}
const registryMethods = {
  ...boundMethods,
  graph: [...graphMethods, 'temporal', 'catalog'],
  timeSeries: [...timeSeriesMethods, 'catalog'],
  messaging: ['send', 'catalog', 'idempotent'],
}

/** Only functions retained for this unit can pull in providers. */
export function namedServicePlan(state: State) {
  const entries = state.namedServices ?? []
  const definitions = entries.filter((entry) => 'file' in entry)
  const hasMessaging = definitions.some((d) => d.service === 'messaging')
  const reads = {
    graph: new Set<string>(),
    messaging: new Set<string>(),
    timeSeries: new Set<string>(),
  }
  const required: Record<
    (typeof registries)[number],
    Record<string, boolean>
  > = {
    graph: Object.create(null),
    messaging: Object.create(null),
    timeSeries: Object.create(null),
  }

  for (const entry of entries) {
    if (
      'funcId' in entry &&
      state.serviceAggregation.usedFunctions.has(entry.funcId)
    ) {
      if (
        entry.service === 'messaging' &&
        ['send', 'catalog'].includes(entry.name) &&
        hasMessaging
      ) {
        throw new Error(
          `Function '${entry.funcId}' uses messaging.${entry.name} with runtime provider selection. Declare dynamicServices: ['messaging'] on this function to include every provider.`
        )
      }
      reads[entry.service].add(entry.name)
    }
  }
  for (const { service, name } of definitions) {
    if (Object.hasOwn(required[service], name)) {
      throw new Error(`Duplicate named service '${service}.${name}'`)
    }
    if (
      ['*', 'then', '__proto__', 'constructor', 'prototype'].includes(name) ||
      registryMethods[service].includes(name)
    ) {
      throw new Error(`Reserved named service '${service}.${name}'`)
    }
    required[service][name] =
      reads[service].has(name) || reads[service].has('*')
  }
  for (const service of registries) {
    for (const name of reads[service])
      if (name !== '*') required[service][name] = true
  }
  // A side-effecting registration cannot be removed independently of its module.
  const selectedFiles = new Set(
    definitions.filter((d) => required[d.service][d.name]).map((d) => d.file)
  )
  for (const { service, name, file } of definitions) {
    if (service !== 'messaging' || required.messaging[name]) continue
    const registration = state.messaging?.meta[name]
    if (registration && registration.type !== 'outbound') continue
    if (selectedFiles.has(file) || state.messaging?.files.has(file)) {
      throw new Error(
        `Move unused messaging provider '${name}' into its own module. '${file}' also contains a required registration.`
      )
    }
  }
  const localEmail =
    !hasMessaging ||
    (!definitions.some(
      (d) => d.service === 'messaging' && d.name === 'email'
    ) &&
      (reads.messaging.has('*') || reads.messaging.has('email')))
  return { definitions, required, localEmail }
}

export function serializeNamedServices(
  state: State,
  output: string,
  mappings: Record<string, string>
) {
  if (!state.namedServices?.length) return ''
  const { definitions, required } = namedServicePlan(state)
  const flags = `\nexport const requiredNamedServices = ${JSON.stringify(required, null, 2)} as const\n`
  if (!definitions.length) return flags

  const types: string[] = []
  const assignments: string[] = []
  const checks: string[] = []
  for (const service of registries) {
    const declarations = definitions.filter(
      (entry) => entry.service === service
    )
    if (!declarations.length) continue
    const members: string[] = []
    const values: string[] = []
    for (const { file, variable, name } of declarations) {
      const path = JSON.stringify(
        getFileImportRelativePath(output, file, mappings)
      )
      const key = JSON.stringify(name)
      const ref = `import(${path})[${JSON.stringify(variable)}]`
      const type =
        service === 'messaging'
          ? `typeof ${ref}`
          : `ReturnType<typeof ${ref}['bind']>`
      members.push(`    readonly ${key}: ${type}`)
      if (!required[service][name]) continue
      const value = `(await import(${path}))[${JSON.stringify(variable)}]`
      values.push(
        `      [${key}]: ${value}${service === 'messaging' ? '' : `.bind(${service})`},`
      )
    }
    types.push(`  ${service}: {\n${members.join('\n')}\n  }`)
    if (!values.length) continue
    if (service !== 'messaging') {
      const label = service === 'graph' ? 'graphs' : 'time series'
      checks.push(`  const ${service} = services.${service}
  if (!${service}) throw new Error('Named ${label} require a ${service} service')`)
      // Class-backed providers can have private state. Keep the original receiver.
      values.unshift(
        // What an addon is handed instead of this app's definitions.
        `      [Symbol.for('pikku.namedProvider')]: ${service},`,
        ...boundMethods[service].map(
          (method) => `      ${method}: ${service}.${method}.bind(${service}),`
        ),
        // Its own receiver, and possibly a getter a spread would not copy.
        ...(service === 'graph' ? ['      temporal: graph.temporal,'] : []),
        `      catalog: ${service}.catalog,`
      )
    } else {
      values.unshift(
        '      ...(services.messaging?.send && { send: services.messaging.send.bind(services.messaging) }),'
      )
    }
    assignments.push(`    ${service}: {
      ...services.${service},
${values.join('\n')}
    },`)
  }
  return `${flags}
export type NamedSingletonServices = RequiredSingletonServices & {
${types.join('\n')}
}

export async function wireNamedServices(
  services: RequiredSingletonServices
): Promise<NamedSingletonServices> {
${checks.join('\n')}
  return Object.assign(services, {
${assignments.join('\n')}
  }) as unknown as NamedSingletonServices
}
`
}

/**
 * An addon's services are built by its own factory, or are the app's, so the
 * runner binds what it declares where the app asks for them.
 */
export function serializeAddonNamedServices(
  state: State,
  output: string,
  mappings: Record<string, string>
) {
  if (!state.namedServices?.length) return ''
  const { definitions, required } = namedServicePlan(state)
  const binders: string[] = []
  for (const service of ['graph', 'timeSeries'] as const) {
    const values = definitions
      .filter((d) => d.service === service && required[service][d.name])
      .map(({ file, variable, name }) => {
        const path = JSON.stringify(
          getFileImportRelativePath(output, file, mappings)
        )
        return `    [${JSON.stringify(name)}]: (await import(${path}))[${JSON.stringify(variable)}].bind(${service}),`
      })
    if (values.length) {
      binders.push(`  ${service}: async (${service}) => ({
${values.join('\n')}
  }),`)
    }
  }
  return binders.length ? `{\n${binders.join('\n')}\n}` : ''
}
