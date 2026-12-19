import { catalogue } from './connectors.js'

const installed = new Map(Object.entries(catalogue))

export const connectors = Object.freeze(
  [...installed].map(([name, { version }]) => Object.freeze({ name, version }))
)

function entryOf(name: string) {
  const entry = installed.get(name)
  if (!entry) throw new Error('Connector is not installed')
  return entry
}

export function versionOf(name: string) {
  return entryOf(name).version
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
  variables: Readonly<Record<string, string>>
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
        return { reveal: () => placeholder }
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

async function load(name: string) {
  const entry = entryOf(name)
  const [exports, setup] = await Promise.all([
    entry.code(),
    entry.setup() as Promise<Setup>,
  ])
  const functions = new Map<
    string,
    {
      services: (
        credential: string,
        variables: Readonly<Record<string, string>>
      ) => Promise<Services>
      handler: Forwarder
    }
  >()
  for (const [id, service] of Object.entries(entry.actions)) {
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
      services: (credential, variables) =>
        createService(setup, service, credential, variables),
      handler,
    })
  }
  return functions
}

const loaded = new Map<string, ReturnType<typeof load>>()

export function loadConnector(name: string) {
  versionOf(name)
  let pending = loaded.get(name)
  if (!pending) {
    pending = load(name)
    loaded.set(name, pending)
    pending.catch(() => loaded.delete(name))
  }
  return pending
}
