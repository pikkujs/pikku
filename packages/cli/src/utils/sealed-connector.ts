import type { InspectorState } from '@pikku/inspector'
import { parseVersionedId } from '@pikku/core/utils'

/**
 * A sealed connector is one file with all of a connector's code, for a host
 * that runs it without a network and without its key. Beside it goes a
 * manifest: what it does, which servers it needs, and what it has to be told.
 * Whoever installs it agrees to that before any of it runs.
 */
export const SEALED_DIR = 'sealed'
export const SEALED_PROGRAM = 'program.js'
export const SEALED_MANIFEST = 'manifest.json'
/** Beside `pikku-addon-meta.gen.json`: whether the addon can run sealed. */
export const SEALED_RESULT = 'pikku-addon-sealed.gen.json'

/** What `pikku all` found when it sealed an addon, for whoever lists or installs it. */
export type SealedResult = {
  /** Trigger sources whose events do not arrive when it runs sealed. */
  leavesOut: string[]
} & ({ runsSealed: true } | { runsSealed: false; why: string[] })

export interface SealedOptions {
  addresses?: string[]
  keyHeader?: string
}

/** What a sealed addon gets of its host, through requests the host answers. */
const HOST_SERVICES = ['content', 'agentRunner']

/** What the inspector asks for as soon as an addon has an agent. A sealed one brings all but the model. */
const AGENT_SERVICES = [
  'agentRunner',
  'agentModelResolver',
  'agentRunState',
  'agentRunService',
  'agentStorage',
]

export interface SealedManifest {
  addresses: string[]
  settings: {
    name: string
    title?: string
    description?: string
    isAddress?: boolean
  }[]
  takesKey: boolean
  keyHeader?: string
  /** The host's services it uses, such as `content` to keep files. */
  services: string[]
  /** What it asks a model for. The host decides which model each one is. */
  models: {
    name: string
    title: string
    description: string
    capabilities: string[]
  }[]
  actions: {
    name: string
    effect: 'read' | 'write'
    description?: string
    input?: object
  }[]
}

type Source = { path: string; exportedName: string }
export interface SealedPlan {
  manifest: SealedManifest
  /** The function each action runs. */
  actions: Record<string, Source>
  agents: Record<string, Source & { outputSchema?: object }>
  key?: { name: string; field?: string }
  /** What its variables are when nobody sets them. */
  defaults: Record<string, string>
}

/** The services `sealConnector` in `@pikku/core/sealed` hands an addon. There is no app to give it others. */
const SEALED_SERVICES = ['logger', 'variables', 'secrets', 'credentialService']

type SealableState = Pick<
  InspectorState,
  'schemas' | 'addonRequiredParentServices' | 'addonFactoryServices'
> & {
  functions: Pick<InspectorState['functions'], 'meta' | 'files'>
  agents: Pick<InspectorState['agents'], 'agentsMeta' | 'files' | 'models'>
  secrets: Pick<InspectorState['secrets'], 'definitions'>
  credentials: Pick<InspectorState['credentials'], 'definitions'>
  variables: Pick<InspectorState['variables'], 'definitions'>
  triggers: Pick<
    InspectorState['triggers'],
    'webhookSourceMeta' | 'sourceMeta' | 'listenerSources'
  >
}

type JsonSchema = {
  type?: string
  format?: string
  default?: unknown
  enum?: unknown[]
  const?: unknown
  properties?: Record<string, JsonSchema>
  required?: string[]
}

const originOf = (address: unknown): string | undefined => {
  if (typeof address !== 'string') return undefined
  const url = URL.parse(address)
  return url?.protocol === 'https:' && !/[{}*]/.test(url.host)
    ? url.origin
    : undefined
}

/** An address nobody can have (RFC 2606, RFC 6762), which stands for the customer's own. */
const isExample = (origin: string | undefined): boolean =>
  origin !== undefined &&
  /(^|[./])example\.(com|net|org)$|\.(example|invalid|local|localhost|test)$/.test(
    origin.replace(/:\d+$/, '')
  )

/** Where a key goes: the whole value, or the only text an object needs. */
const keyField = (
  schema: JsonSchema | undefined
): { field?: string } | undefined => {
  if (!schema || schema.type === 'string') return {}
  const required = schema.required ?? []
  const [field] = required
  return required.length === 1 && schema.properties?.[field!]?.type === 'string'
    ? { field }
    : undefined
}

/**
 * What a connector's sealed file holds, from what the inspector found. Every
 * reason it cannot be sealed is returned at once, in words for its maker.
 */
export const planSealedConnector = (
  state: SealableState,
  options: SealedOptions,
  /** Servers its code names without declaring them. */
  mentioned: string[] = []
): { plan: SealedPlan } | { problems: string[] } => {
  const problems: string[] = []
  const schemaOf = (schema: unknown): JsonSchema | undefined =>
    typeof schema === 'string'
      ? (state.schemas[schema] as JsonSchema | undefined)
      : ((schema ?? undefined) as JsonSchema | undefined)

  // Nothing comes in to a sealed connector, so what only receives is left out.
  const receiving = new Set(
    Object.values(state.triggers.webhookSourceMeta).flatMap(
      ({ receive, check, setup, teardown, credential }) =>
        [receive, check, setup, teardown, credential].filter(
          (name) => name !== undefined
        )
    )
  )

  const actions: SealedPlan['actions'] = {}
  const described = new Map<
    string,
    { version: number; action: SealedManifest['actions'][number] }
  >()
  for (const [id, meta] of Object.entries(state.functions.meta)) {
    const source = state.functions.files.get(id)
    if (meta.functionType !== 'user' || !source || receiving.has(id)) continue
    const { baseName, version } = parseVersionedId(id)
    if ((described.get(baseName)?.version ?? 0) > (version ?? 1)) continue
    const input = meta.inputSchemaName
      ? schemaOf(meta.inputSchemaName)
      : undefined
    const description = meta.description ?? meta.title
    actions[baseName] = source
    described.set(baseName, {
      version: version ?? 1,
      action: {
        name: baseName,
        effect: meta.readonly ? 'read' : 'write',
        ...(description && { description: description.slice(0, 500) }),
        ...(typeof input === 'object' && input && { input }),
      },
    })
  }
  if (described.size === 0) problems.push('It has no functions to call.')

  const { agents, models } = planAgents(state, schemaOf, problems)
  const asksModels = Object.keys(agents).length > 0
  // An agent brings these along by itself. A function or factory that names one wants more than `rpc.agent.run`.
  const named = new Set([
    ...(state.addonFactoryServices ?? []),
    ...Object.values(state.functions.meta).flatMap(
      ({ services }) => services?.services ?? []
    ),
  ])
  const needs = state.addonRequiredParentServices
    .filter(
      (name) => !asksModels || !AGENT_SERVICES.includes(name) || named.has(name)
    )
    .sort()
  const missing = needs.filter(
    (name) => !SEALED_SERVICES.includes(name) && name !== 'content'
  )
  if (missing.length > 0) {
    problems.push(
      `It uses ${missing.join(', ')} of the app it is in, which a sealed addon does not get.`
    )
  }

  const settings: SealedManifest['settings'] = []
  const defaults: Record<string, string> = {}
  const addresses = new Set<string>()
  for (const address of options.addresses ?? []) {
    const origin = originOf(address)
    if (origin === undefined || origin !== address.replace(/\/$/, '')) {
      problems.push(
        `addon.sealed.addresses has '${address}'. Use a whole server, like https://api.example.com.`
      )
    } else {
      addresses.add(origin)
    }
  }
  for (const variable of state.variables.definitions) {
    const schema = schemaOf(variable.schema)
    const name = variable.variableId
    const choices = schema?.enum ?? []
    const fallback =
      schema?.default ??
      schema?.const ??
      (choices.length === 1 ? choices[0] : undefined)
    if (fallback !== undefined && !isExample(originOf(fallback))) {
      defaults[name] =
        typeof fallback === 'string' ? fallback : JSON.stringify(fallback)
      const origin = originOf(fallback)
      if (origin) addresses.add(origin)
      continue
    }
    if (variable.optional) continue
    const origins = choices.map(originOf)
    for (const origin of origins)
      if (origin && !isExample(origin)) addresses.add(origin)
    const isAddress =
      isExample(originOf(fallback)) ||
      (choices.length === 0 &&
        (schema?.format === 'uri' || /(^|_)URL$/i.test(name)))
    settings.push({
      name,
      title: variable.displayName.slice(0, 100),
      ...(variable.description && {
        description: variable.description.slice(0, 500),
      }),
      ...(isAddress && { isAddress }),
    })
  }

  // The app's own half of an OAuth sign-in, and where its tokens go.
  const signingIn = new Set(
    state.credentials.definitions.flatMap(({ oauth2 }) => [
      oauth2?.appCredentialSecretId,
      oauth2?.tokenSecretId,
    ])
  )
  const keys = [
    ...state.secrets.definitions.map((secret) => ({
      name: secret.secretId,
      schema: schemaOf(secret.schema),
      isOAuth: 'oauth2' in secret && secret.oauth2 !== undefined,
      allowedHosts: secret.allowedHosts ?? [],
    })),
    ...state.credentials.definitions.map((credential) => ({
      name: credential.name,
      schema: schemaOf(credential.schema),
      isOAuth: credential.oauth2 !== undefined,
      allowedHosts: [],
    })),
  ].filter(({ name }) => !receiving.has(name) && !signingIn.has(name))
  let key: SealedPlan['key']
  const [asked] = keys
  if (keys.length > 1) {
    problems.push(
      `It asks for ${keys.length} keys (${keys.map((k) => k.name).join(', ')}). A sealed connector has one at most.`
    )
  } else if (asked) {
    const slot = keyField(asked.schema)
    if (asked.isOAuth) {
      problems.push(
        `'${asked.name}' signs in with OAuth, which a sealed connector cannot do yet.`
      )
    } else if (!slot) {
      problems.push(
        `'${asked.name}' holds more than one value. A sealed connector has one key at most.`
      )
    } else {
      key = { name: asked.name, ...slot }
    }
    for (const host of asked.allowedHosts) {
      const origin = originOf(`https://${host}`)
      if (origin) addresses.add(origin)
    }
  }

  // One that takes no key and names no server needs none, like a converter.
  const reachesNothing =
    addresses.size === 0 && !settings.some((s) => s.isAddress)
  if (reachesNothing && (asked || mentioned.length > 0)) {
    problems.push(
      mentioned.length > 0
        ? `It does not say which servers it talks to. Its code names ${mentioned.join(', ')}. List the ones it needs in addon.sealed.addresses.`
        : 'It does not say which servers it talks to. List them in addon.sealed.addresses, like ["https://api.example.com"].'
    )
  }

  if (problems.length > 0) return { problems }
  return {
    plan: {
      manifest: {
        addresses: [...addresses].sort(),
        settings,
        takesKey: key !== undefined,
        ...(options.keyHeader && {
          keyHeader: options.keyHeader.toLowerCase(),
        }),
        services: HOST_SERVICES.filter((name) =>
          name === 'agentRunner' ? asksModels : needs.includes(name)
        ),
        models,
        actions: [...described.values()]
          .map(({ action }) => action)
          .sort((a, b) => (a.name < b.name ? -1 : 1)),
      },
      actions,
      agents,
      key,
      defaults,
    },
  }
}

/** The agents a sealed addon can ask. Each asks a declared model once, and gets its whole answer. */
const planAgents = (
  state: SealableState,
  schemaOf: (schema: unknown) => JsonSchema | undefined,
  problems: string[]
) => {
  const agents: SealedPlan['agents'] = {}
  const used = new Set<string>()
  for (const [name, meta] of Object.entries(state.agents.agentsMeta)) {
    const source = state.agents.files.get(name)
    if (!source) continue
    const more = [
      meta.tools?.length && 'tools',
      meta.agents?.length && 'other agents',
      meta.workflows?.length && 'workflows',
      meta.memory && 'memory',
      // It gets the app's services, and there is no app.
      (meta.middleware?.length || meta.agentMiddleware?.length) && 'middleware',
    ].filter((part) => typeof part === 'string')
    if (more.length > 0) {
      problems.push(
        `Its agent '${name}' uses ${more.join(', ')}, which a sealed addon cannot do yet.`
      )
    }
    if (!state.agents.models?.[meta.model]) {
      problems.push(
        `Its agent '${name}' names the model '${meta.model}'. Declare it with defineModel, so whoever installs the addon can choose one.`
      )
    }
    used.add(meta.model)
    const outputSchema = meta.outputSchema
      ? schemaOf(meta.outputSchema)
      : undefined
    agents[name] = { ...source, ...(outputSchema && { outputSchema }) }
  }
  const models: SealedManifest['models'] = Object.entries(
    state.agents.models ?? {}
  )
    .filter(([name]) => used.has(name))
    .map(([name, model]) => ({
      name,
      title: model.name.slice(0, 100),
      description: model.description.slice(0, 500),
      capabilities: [...(model.capabilities ?? [])],
    }))
    .sort((a, b) => (a.name < b.name ? -1 : 1))
  return { agents, models }
}

/** The trigger sources of an addon. Nothing comes in to a sealed one, so they stay silent. */
export const silentSources = ({ triggers }: SealableState): string[] =>
  [
    ...new Set([
      ...Object.keys(triggers.webhookSourceMeta),
      ...Object.keys(triggers.sourceMeta),
      ...(triggers.listenerSources ?? []),
    ]),
  ].sort()

/** The servers source code names in its strings. A guess to show its maker, never something to allow. */
export const serversNamedIn = (code: string): string[] => {
  const spoken =
    /\b(?:docsUrl|description|homepage|title)\s*:\s*(?:'[^'\n]*'|"[^"\n]*"|`[^`]*`)/g
  const found = code
    .replace(/\/\*[\s\S]*?\*\/|(^|\s)\/\/.*$/gm, '')
    .replace(spoken, '')
    .matchAll(/['"`](https:\/\/[^'"`\s]+)/g)
  return [
    ...new Set(
      [...found].flatMap(([, address]) => {
        const origin = originOf(address)
        return origin && !isExample(origin) ? [origin] : []
      })
    ),
  ].sort()
}

/** What of a package an app could import: a sealed addon offers only its description and `sealed/`. */
export const importableFrom = (exports: unknown): string[] => {
  if (typeof exports === 'string') {
    return exports.endsWith('.json') || exports.startsWith(`./${SEALED_DIR}/`)
      ? []
      : [exports]
  }
  return typeof exports === 'object' && exports !== null
    ? [...new Set(Object.values(exports).flatMap(importableFrom))]
    : []
}

type Factory = { path: string; variable: string }

/** The module everything is bundled from. `importPath` says how it reaches a source file. */
export const serializeSealedEntry = (
  { manifest, actions, agents, key, defaults }: SealedPlan,
  factories: { singleton?: Factory; wire?: Factory },
  importPath: (file: string) => string
): string => {
  const names = Object.keys(actions).sort()
  const imports = names.map(
    (name, i) =>
      `import { ${actions[name]!.exportedName} as action${i} } from ${JSON.stringify(importPath(actions[name]!.path))}`
  )
  const options = [
    `actions: { ${names.map((name, i) => `${JSON.stringify(name)}: action${i}`).join(', ')} }`,
    `defaults: ${JSON.stringify(defaults)}`,
  ]
  if (key) options.push(`key: ${JSON.stringify(key)}`)
  const asked = Object.entries(agents).map(
    ([name, { path, exportedName, outputSchema }], i) => {
      imports.push(
        `import { ${exportedName} as agent${i} } from ${JSON.stringify(importPath(path))}`
      )
      return `${JSON.stringify(name)}: { agent: agent${i}${outputSchema ? `, outputSchema: ${JSON.stringify(outputSchema)}` : ''} }`
    }
  )
  if (asked.length > 0) {
    const models = Object.fromEntries(
      manifest.models.map(({ name, title, description, capabilities }) => [
        name,
        { name: title, description, capabilities },
      ])
    )
    options.push(
      `agents: sealAgents({ agents: { ${asked.join(', ')} }, models: ${JSON.stringify(models)} })`
    )
  }
  for (const [option, factory] of [
    ['createSingletonServices', factories.singleton],
    ['createWireServices', factories.wire],
  ] as const) {
    if (!factory) continue
    imports.push(
      `import { ${factory.variable === option ? option : `${factory.variable} as ${option}`} } from ${JSON.stringify(importPath(factory.path))}`
    )
    options.push(option)
  }
  return `import { AsyncLocalStorage } from 'node:async_hooks'
import { sealConnector } from '@pikku/core/sealed'
${asked.length > 0 ? "import { sealAgents } from '@pikku/core/agent'\n" : ''}${imports.join('\n')}

export default sealConnector({
  context: new AsyncLocalStorage(),
  ${options.join(',\n  ')},
})
`
}
