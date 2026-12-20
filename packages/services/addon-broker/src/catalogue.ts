import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const installed = new Map<string, string>(
  Object.entries(require('./connectors.json'))
)

export const connectors = Object.freeze(
  [...installed].map(([name, version]) => Object.freeze({ name, version }))
)

const releases = new Map<string, string>()
for (const { name, version, id } of require('./releases.json') as {
  name: string
  version: string
  id: string
}[])
  releases.set(name + '@' + version, id)
export const connectorVersions = (name: string) =>
  [...releases.keys()]
    .filter((k) => k.startsWith(name + '@'))
    .map((k) => k.slice(name.length + 1))

export function versionOf(name: string, requested?: string) {
  const version = requested ?? installed.get(name)
  if (!version || !installed.has(name) || !releases.has(name + '@' + version))
    throw new Error('Connector is not installed')
  return version
}

type Schema = { parseAsync: (data: unknown) => Promise<unknown> }
type Forwarder = {
  input?: Schema
  output?: Schema
  func: (services: Record<string, unknown>, input: unknown) => Promise<unknown>
}

type Services = Record<string, unknown>
type Setup = {
  createSingletonServices?: (
    config: object,
    services: Services
  ) => Promise<Services>
  createWireServices?: (services: Services, wire: object) => Promise<Services>
}

// Let the original services build their requests with inert credentials.
// The host applies the real authentication only at the HTTP boundary.
async function createService(
  setup: Setup,
  service: string,
  credential: string,
  variables: Readonly<Record<string, string>>,
  publicFields?: Readonly<Record<string, string>>
) {
  const placeholder = 'pikku-broker-placeholder'
  function check(name: string) {
    if (name !== credential) throw new Error('Unapproved connector credential')
  }
  const base = {
    variables: {
      get: (key: string) =>
        Object.hasOwn(variables, key) ? variables[key] : undefined,
    },
    secrets: {
      hasSecret: async (name: string) => name === credential,
      getSecret: async (name: string) => {
        check(name)
        return {
          reveal: () =>
            publicFields
              ? {
                  ...publicFields,
                  accessToken: placeholder,
                  apiKey: placeholder,
                  token: placeholder,
                }
              : placeholder,
        }
      },
    },
  }
  const wire = {
    async getCredential(name: string) {
      check(name)
      return {
        accessToken: placeholder,
        apiKey: placeholder,
        token: placeholder,
      }
    },
  }
  const services = (await setup.createSingletonServices?.({}, base)) ?? base
  const perRequest = await setup.createWireServices?.(services, wire)
  const instance = perRequest?.[service] ?? (services as Services)[service]
  if (!instance) throw new Error('Unavailable connector service')
  return { [service]: instance }
}

async function load(id: string) {
  const meta: Record<string, string> = require(`./connectors/${id}.json`)
  const [exports, setup] = await Promise.all([
    import(`./connectors/${id}.js`),
    import(`./connectors/${id}.services.js`) as Promise<Setup>,
  ])
  const functions = new Map<
    string,
    {
      services: (
        credential: string,
        variables: Readonly<Record<string, string>>,
        publicFields?: Readonly<Record<string, string>>
      ) => Promise<Services>
      handler: Forwarder
    }
  >()
  for (const [id, service] of Object.entries(meta)) {
    const handler = exports[id]
    if (
      !Object.hasOwn(exports, id) ||
      typeof handler?.func !== 'function' ||
      handler.auth ||
      handler.permissions ||
      handler.scopes ||
      handler.middleware ||
      (handler.input && !handler.input.parseAsync) ||
      (handler.output && !handler.output.parseAsync)
    )
      continue
    functions.set(id, {
      services: (credential, variables, publicFields) =>
        createService(setup, service, credential, variables, publicFields),
      handler,
    })
  }
  return functions
}

const loaded = new Map<string, ReturnType<typeof load>>()

export function loadConnector(name: string, version?: string) {
  const id = releases.get(name + '@' + versionOf(name, version))!
  let pending = loaded.get(id)
  if (!pending) {
    pending = load(id)
    loaded.set(id, pending)
    pending.catch(() => loaded.delete(id))
  }
  return pending
}
