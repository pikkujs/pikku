import { BadGatewayError, BadRequestError } from '@pikku/core/errors'
import { approveConnector, type Connection } from './access.js'
import type { OAuthClient, ConnectorFetch } from './oauth.js'

export function readerInfo(client: OAuthClient) {
  if (!client.research) return []
  const { label, description, links, packageName } = client.research
  return [
    {
      registrationId: client.registrationId,
      policy: client.binding,
      label,
      description,
      packageName,
      links: [...links],
    },
  ]
}
export type ResearchReader = ReturnType<typeof readerInfo>[number]

/** Only copy an identifier out of the owner's link. Its host, query and fragment never enter the API request. */
export function resourceId(links: string[], input: string) {
  if (!links.length && !input) return 'account'
  const url = URL.parse(input)
  if (url && !url.username && !url.password) {
    for (const prefix of links) {
      const base = new URL(prefix)
      if (
        base.origin !== url.origin ||
        !base.pathname.endsWith('/') ||
        !url.pathname.startsWith(base.pathname)
      )
        continue
      const id = url.pathname.slice(base.pathname.length).split('/')[0]!
      if (/^[A-Za-z0-9_-]{1,200}$/.test(id)) return id
    }
  }
  throw new BadRequestError('Choose a supported file link.')
}

export async function selected(
  response: Response,
  fields: string[][],
  token: string
) {
  if (!response.ok || !response.body) throw new Error()
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if ((size += value.length) > 4_000_000) throw new Error()
      chunks.push(value)
    }
  } finally {
    await reader.cancel()
  }
  const doc: unknown = JSON.parse(Buffer.concat(chunks).toString())
  return projectFields(doc, fields, token)
}

export function projectFields(doc: unknown, fields: string[][], token: string) {
  const lines: string[] = []
  for (const path of fields) {
    let values = [doc]
    for (const key of path) {
      values = values
        .flatMap((value) => {
          if (!value || typeof value !== 'object' || !Object.hasOwn(value, key))
            return []
          const child = (value as Record<string, unknown>)[key]
          return Array.isArray(child) ? child.slice(0, 40) : [child]
        })
        .slice(0, 40)
    }
    for (const value of values
      .flatMap((v) => (Array.isArray(v) ? v.slice(0, 40) : [v]))
      .slice(0, 40)) {
      if (typeof value !== 'number' && typeof value !== 'string') continue
      const text = String(value).trim()
      if (text && !text.includes(token))
        lines.push(text.replace(/\s+/g, ' ').slice(0, 160))
    }
  }
  if (!lines.length) throw new Error()
  return [...new Set(lines)].slice(0, 40)
}

export async function readResource(
  client: OAuthClient,
  source: Connection<string>,
  runId: string,
  link: string,
  send: ConnectorFetch
) {
  const definition = client.research
  if (
    !definition ||
    Boolean(definition.links.length) !== definition.url.includes('{id}')
  )
    throw new BadRequestError('This source is unavailable.')
  const resource = resourceId(definition.links, link)
  const grant = approveConnector(
    source,
    {
      credential: client.credential.name,
      operations: {
        inspect: {
          effect: 'read',
          scopes: client.scopes,
          async execute(token, id) {
            const response = await send(definition.url.replaceAll('{id}', id), {
              method: 'GET',
              redirect: 'error',
              signal: AbortSignal.timeout(15000),
              headers: {
                authorization: 'Bearer ' + token,
                accept: 'application/json',
              },
            })
            return selected(response, definition.fields, token)
          },
        },
      },
    },
    {
      consumer: {
        purpose: 'research',
        runId,
        projectId: source.projectId,
        organizationId: source.organizationId,
      },
      operations: ['inspect'],
      resource,
      expiresAt: Date.now() + 60000,
    }
  )
  try {
    const tools = grant.forConsumer({
      purpose: 'research',
      runId,
      projectId: source.projectId,
      organizationId: source.organizationId,
    })
    return (await tools.execute('inspect')) as string[]
  } catch {
    throw new BadGatewayError('Could not read the selected resource.')
  } finally {
    grant.revoke()
  }
}
