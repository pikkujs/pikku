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

/** The variable its host puts what stands for its key in. */
export const SEALED_KEY = 'ADDON_KEY'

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

export interface SealedPlan {
  manifest: SealedManifest
  /** The function each action runs. */
  actions: Record<string, { id: string }>
  key?: { name: string; field?: string; isCredential?: boolean }
  /** What its variables are when nobody sets them. */
  defaults: Record<string, string>
}

/** The services a sealed addon always has. There is no app to give it others. */
const SEALED_SERVICES = ['logger', 'variables', 'secrets', 'credentialService']

/** What functions read that no app has to give, as the inspector leaves out too. */
const NOT_OF_AN_APP = [
  'rpc',
  'mcp',
  'channel',
  'userSession',
  'config',
  'schema',
]

type SealableState = Pick<
  InspectorState,
  'schemas' | 'addonRequiredParentServices' | 'addonFactoryServices'
> & {
  filesAndMethods: Pick<
    InspectorState['filesAndMethods'],
    'singletonServicesFactory' | 'wireServicesFactory'
  >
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
    const isOwn = state.functions.files.has(id)
    if (meta.functionType !== 'user' || !isOwn || receiving.has(id)) continue
    const { baseName, version } = parseVersionedId(id)
    if ((described.get(baseName)?.version ?? 0) > (version ?? 1)) continue
    const input = meta.inputSchemaName
      ? schemaOf(meta.inputSchemaName)
      : undefined
    const description = meta.description ?? meta.title
    actions[baseName] = { id }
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

  const models = planModels(state, problems)
  const asksModels = Object.keys(state.agents.agentsMeta).some((name) =>
    state.agents.files.has(name)
  )
  // An agent brings these along by itself. A function or factory that names one wants more than `rpc.agent.run`.
  const byFunctions = Object.entries(state.functions.meta)
    .filter(([id]) => !(id in state.agents.agentsMeta))
    .flatMap(([, { services }]) => services?.services ?? [])
    .filter((name) => !NOT_OF_AN_APP.includes(name))
  const named = new Set([...(state.addonFactoryServices ?? []), ...byFunctions])
  // Without a factory its functions get the app's services as they are.
  const { singletonServicesFactory, wireServicesFactory } =
    state.filesAndMethods
  const hasFactory = singletonServicesFactory || wireServicesFactory
  const needs = [
    ...new Set([
      ...state.addonRequiredParentServices,
      ...(hasFactory ? [] : byFunctions),
    ]),
  ]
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
      isCredential: false,
      allowedHosts: secret.allowedHosts ?? [],
    })),
    ...state.credentials.definitions.map((credential) => ({
      name: credential.name,
      schema: schemaOf(credential.schema),
      isOAuth: credential.oauth2 !== undefined,
      isCredential: true,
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
      key = {
        name: asked.name,
        ...slot,
        ...(asked.isCredential && { isCredential: true }),
      }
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
      key,
      defaults,
    },
  }
}

/** The models a sealed addon's agents ask, each once, for a whole answer. */
const planModels = (
  state: SealableState,
  problems: string[]
): SealedManifest['models'] => {
  const used = new Set<string>()
  for (const [name, meta] of Object.entries(state.agents.agentsMeta)) {
    if (!state.agents.files.has(name)) continue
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
  }
  return Object.entries(state.agents.models ?? {})
    .filter(([name]) => used.has(name))
    .map(([name, model]) => ({
      name,
      title: model.name.slice(0, 100),
      description: model.description.slice(0, 500),
      capabilities: [...(model.capabilities ?? [])],
    }))
    .sort((a, b) => (a.name < b.name ? -1 : 1))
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

/** Where a sealed addon sends what it wants done with files. Nobody can own it (RFC 6761), so only its host can answer. */
const CONTENT_ORIGIN = 'https://content.invalid'

/**
 * The `content` of a sealed addon. It has no store of its own: each call is a
 * request to its host, `<origin>/<method>?args=<json>`, a GET when it only
 * reads. The host decides which folder that is, and how much fits in it.
 */
const SEALED_CONTENT = `
declare const Buffer: {
  from(bytes: ArrayBuffer): Awaited<ReturnType<ContentService['readFileAsBuffer']>>
}
const askHost = async (method: 'GET' | 'POST', name: string, args: object, body?: ArrayBuffer) => {
  const url = new URL(name, ${JSON.stringify(CONTENT_ORIGIN)})
  url.searchParams.set('args', JSON.stringify(args))
  const response = await fetch(url, { method, body })
  if (!response.ok) throw new Error('The host refused content.' + name)
  return response
}
const read = async (name: string, args: object) => (await askHost('GET', name, args)).json()
const write = async (name: string, args: object, body?: ArrayBuffer) =>
  (await askHost('POST', name, args, body)).json()
const notHere = (name: string) => async () => {
  throw new Error(name + ' is not allowed in a sealed addon')
}
const content: ContentService = {
  signContentKey: (args) => read('signContentKey', args),
  getUploadURL: (args) => write('getUploadURL', args),
  getDownloadURL: (args) => read('getDownloadURL', args),
  writeFile: async ({ stream, ...args }) => {
    const chunks: BlobPart[] = []
    for await (const chunk of stream as AsyncIterable<BlobPart>) chunks.push(chunk)
    return write('writeFile', args, await new Blob(chunks).arrayBuffer())
  },
  readFile: async (args) => (await askHost('GET', 'readFile', args)).body!,
  readFileAsBuffer: async (args) =>
    Buffer.from(await (await askHost('GET', 'readFile', args)).arrayBuffer()),
  deleteFile: (args) => write('deleteFile', args),
  deleteByPrefix: (bucket, prefix, visibility) =>
    write('deleteByPrefix', { bucket, prefix, visibility }),
  listFilesByPrefix: (bucket, prefix, visibility) =>
    read('listFilesByPrefix', { bucket, prefix, visibility }),
  listFileInfoByPrefix: (bucket, prefix, visibility) =>
    read('listFileInfoByPrefix', { bucket, prefix, visibility }),
  signURL: notHere('signURL'),
  copyFile: notHere('copyFile'),
}
`

/**
 * An addon's agents ask a model as in any app, at the address and with the key
 * its host sets. Without them it has no `agentRunner`. The host picks the model
 * for each name, so the name goes out as it was declared.
 */
const sealedAgentRunner = (ai: AiPackages) => ({
  imports: [
    `import { InMemoryAgentRunStateService } from '@pikku/core/services'`,
    `import { VercelAgentRunner } from ${JSON.stringify(ai.runner)}`,
    `import { createOpenAICompatible } from ${JSON.stringify(ai.provider)}`,
  ],
  code: `
const { OPENAI_BASE_URL: baseURL, OPENAI_API_KEY: apiKey } = process.env
if (baseURL && apiKey) {
  services.agentRunner = new VercelAgentRunner({
    '*': createOpenAICompatible({ name: 'host', baseURL, apiKey, supportsStructuredOutputs: true }),
  })
}
services.agentRunState = new InMemoryAgentRunStateService()
services.agentModelResolver = async ({ alias, definition }) => ({
  model: 'host/' + alias,
  capabilities: definition.capabilities ?? [],
})
`,
})

/** Where to import the model runner and its provider from. */
export type AiPackages = { runner: string; provider: string }

/**
 * The module everything is bundled from: an ordinary request handler for the
 * addon as an app would wire it. `POST /rpc/<action>` with `{ data }` answers
 * what the function returns, or the status of the error it threw.
 */
export const serializeSealedEntry = (
  { manifest, actions, key, defaults }: SealedPlan,
  addon: { packageName: string; bootstrap: string; ai?: AiPackages }
): string => {
  const ai = addon.ai && sealedAgentRunner(addon.ai)
  const hasContent = manifest.services.includes('content')
  const keyValue = key?.field
    ? `{ ${JSON.stringify(key.field)}: process.env.${SEALED_KEY} }`
    : `process.env.${SEALED_KEY}`
  const classes = [
    'ConsoleLogger',
    'LocalSecretService',
    'LocalVariablesService',
    'PikkuSessionService',
    ...(key?.isCredential ? ['LocalCredentialService'] : []),
  ].sort()
  return `import ${JSON.stringify(addon.bootstrap)}
import { wireAddon } from '@pikku/core/addon'
import { runPikkuFunc } from '@pikku/core/function'
import { ${classes.join(', ')} } from '@pikku/core/services'
${hasContent ? "import type { ContentService } from '@pikku/core/services'\n" : ''}import { pikkuState } from '@pikku/core/state'
import type { CoreSingletonServices } from '@pikku/core/types'
${ai ? ai.imports.join('\n') + '\n' : ''}
// The addon it is compiled with may have no types for these.
declare const process: { env: Record<string, string | undefined> }
const actions = new Map(${JSON.stringify(Object.entries(actions).map(([name, { id }]) => [name, `sealed:${id}`]))})
const idOf = (name: string): string | undefined => {
  try {
    return actions.get(decodeURIComponent(name))
  } catch {
    return undefined
  }
}
// Its host has already checked who is asking, and gives it one folder.
wireAddon({ name: 'sealed', package: ${JSON.stringify(addon.packageName)}, globalContent: 'Its host scopes it.' })
const session = { userId: 'host', scopes: ['*'] }
/** The one an app answers with. */
const statusOf = (error: unknown): number => {
  const errors = pikkuState(null, 'misc', 'errors')
  let kind: unknown = (error as Error | undefined)?.constructor
  for (; typeof kind === 'function'; kind = Object.getPrototypeOf(kind)) {
    const known = errors.get(kind as never)
    if (known) return known.status
  }
  return 500
}
${hasContent ? SEALED_CONTENT : ''}
const variables = new LocalVariablesService({ ...${JSON.stringify(defaults)}, ...process.env })
const secrets = new LocalSecretService(new LocalVariablesService({}))
const services: CoreSingletonServices = {
  config: {},
  logger: new ConsoleLogger(),
  variables,
  secrets,${hasContent ? '\n  content,' : ''}
}
${ai ? ai.code : ''}${
    key
      ? key.isCredential
        ? `
const credentials = new LocalCredentialService()
services.credentialService = credentials
const ready = process.env.${SEALED_KEY}
  ? Promise.all([undefined, session.userId].map((user) =>
      credentials.set(${JSON.stringify(key.name)}, ${keyValue}, user)))
  : undefined
`
        : `
const ready = process.env.${SEALED_KEY}
  ? secrets.setSecret(${JSON.stringify(key.name)}, ${keyValue})
  : undefined
`
      : ''
  }
pikkuState(null, 'package', 'singletonServices', services)

export default {
  fetch: async (request: Request): Promise<Response> => {
    const name = new URL(request.url).pathname.replace(/^\\/rpc\\//, '')
    const id = idOf(name)
    if (request.method !== 'POST' || !id) return new Response(null, { status: 404 })
    const body = (await request.json().catch(() => undefined)) as { data?: unknown } | null | undefined
    if (typeof body !== 'object' || !body) return new Response(null, { status: 422 })
    try {
      ${key ? 'await ready\n      ' : ''}const { data } = body
      const sessionService = new PikkuSessionService()
      sessionService.setInitial(session)
      const result = await runPikkuFunc('rpc', id, id, {
        singletonServices: services,
        data: () => data,
        wire: { session },
        sessionService,
      })
      return Response.json(result ?? null)
    } catch (error) {
      // Only what kind of error it was gets out, never its words.
      return new Response(null, { status: statusOf(error) })
    }
  },
}
`
}
