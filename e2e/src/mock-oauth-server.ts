import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'http'
import { LocalVariablesService } from '@pikku/core/services'

const MOCK_PORT = Number(
  new LocalVariablesService().get('MOCK_OAUTH_PORT') ?? 4098
)

/**
 * The two people the mock provider can sign in. Their tokens and documents are
 * fixed and distinct, so a test can tell exactly whose data a call returned.
 * Asking `/authorize` for `mock_user=<name>` signs that one in; without it the
 * provider issues its anonymous tokens, which open no documents.
 */
export const MOCK_USERS = {
  alice: {
    accessToken: 'mock-access-token-alice',
    refreshToken: 'mock-refresh-token-alice',
    documents: [
      {
        id: 'doc-alice-brief',
        name: 'Alice brand brief',
        text: 'Alice runs a pottery studio.',
      },
    ],
  },
  bob: {
    accessToken: 'mock-access-token-bob',
    refreshToken: 'mock-refresh-token-bob',
    documents: [
      {
        id: 'doc-bob-notes',
        name: 'Bob meeting notes',
        text: 'Bob sells bicycle parts.',
      },
    ],
  },
}

type MockUserName = keyof typeof MOCK_USERS

const mockUserBy = (
  match: (name: MockUserName) => boolean
): MockUserName | undefined =>
  (Object.keys(MOCK_USERS) as MockUserName[]).find(match)

const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(body))
}

const userTokens = (name: MockUserName) => ({
  access_token: MOCK_USERS[name].accessToken,
  refresh_token: MOCK_USERS[name].refreshToken,
  expires_in: 3600,
  token_type: 'Bearer',
  scope: 'read',
})

/** The data API. Every route answers only for the owner of the bearer token. */
const serveDocuments = (
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string
) => {
  const owner = mockUserBy(
    (name) =>
      req.headers.authorization === `Bearer ${MOCK_USERS[name].accessToken}`
  )
  if (!owner) {
    return json(res, 401, { error: 'invalid_token' })
  }
  const { documents } = MOCK_USERS[owner]
  if (pathname === '/documents' && req.method === 'POST') {
    let body = ''
    req.on('data', (chunk) => (body += chunk))
    req.on('end', () =>
      json(res, 200, {
        id: `doc-${owner}-created`,
        name: String(JSON.parse(body).name),
      })
    )
    return
  }
  if (pathname === '/documents' && req.method === 'GET') {
    return json(res, 200, {
      documents: documents.map(({ id, name }) => ({ id, name })),
    })
  }
  const [, , id, part] = pathname.split('/')
  const document = documents.find((candidate) => candidate.id === id)
  if (!document || req.method !== 'GET') {
    return json(res, 404, { error: 'not_found' })
  }
  return part === 'content'
    ? json(res, 200, { id: document.id, text: document.text })
    : json(res, 200, { id: document.id, name: document.name, owner })
}

let server: Server | undefined
let lastAuthRequest: { state: string; redirectUri: string } | undefined

export function getLastAuthRequest() {
  return lastAuthRequest
}

export function startMockOAuthServer(): Promise<Server> {
  if (server) {
    return Promise.resolve(server)
  }
  return new Promise((resolve, reject) => {
    const s = createServer((req, res) => {
      const url = new URL(req.url!, `http://localhost:${MOCK_PORT}`)

      if (url.pathname === '/authorize' && req.method === 'GET') {
        const state = url.searchParams.get('state') ?? ''
        const redirectUri = url.searchParams.get('redirect_uri') ?? ''
        lastAuthRequest = { state, redirectUri }
        const requested = url.searchParams.get('mock_user')
        const user = mockUserBy((name) => name === requested)
        const code = user ? `mock-auth-code-${user}` : 'mock-auth-code'
        const callbackUrl = `${redirectUri}?code=${code}&state=${encodeURIComponent(state)}`
        res.writeHead(302, { Location: callbackUrl })
        res.end()
        return
      }

      if (url.pathname === '/token' && req.method === 'POST') {
        let body = ''
        req.on('data', (chunk) => (body += chunk))
        req.on('end', () => {
          const params = new URLSearchParams(body)
          const grantType = params.get('grant_type')

          const user = mockUserBy(
            (name) =>
              (grantType === 'authorization_code' &&
                params.get('code') === `mock-auth-code-${name}`) ||
              (grantType === 'refresh_token' &&
                params.get('refresh_token') === MOCK_USERS[name].refreshToken)
          )
          if (user) {
            return json(res, 200, userTokens(user))
          }

          if (grantType === 'authorization_code') {
            const code = params.get('code')
            if (code !== 'mock-auth-code') {
              res.writeHead(400, { 'Content-Type': 'application/json' })
              res.end(JSON.stringify({ error: 'invalid_grant' }))
              return
            }
            res.writeHead(200, { 'Content-Type': 'application/json' })
            res.end(
              JSON.stringify({
                access_token: 'mock-access-token-' + Date.now(),
                refresh_token: 'mock-refresh-token',
                expires_in: 3600,
                token_type: 'Bearer',
                scope: 'read write',
              })
            )
            return
          }

          if (grantType === 'refresh_token') {
            res.writeHead(200, { 'Content-Type': 'application/json' })
            res.end(
              JSON.stringify({
                access_token: 'mock-refreshed-token-' + Date.now(),
                refresh_token: 'mock-refresh-token',
                expires_in: 3600,
                token_type: 'Bearer',
                scope: 'read write',
              })
            )
            return
          }

          res.writeHead(400, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ error: 'unsupported_grant_type' }))
        })
        return
      }

      if (
        url.pathname === '/documents' ||
        url.pathname.startsWith('/documents/')
      ) {
        return serveDocuments(req, res, url.pathname)
      }

      res.writeHead(404)
      res.end('Not found')
    })

    s.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRINUSE') {
        resolve(s)
      } else {
        reject(err)
      }
    })
    s.listen(MOCK_PORT, () => {
      server = s
      resolve(s)
    })
  })
}

export function stopMockOAuthServer(): void {
  if (server) {
    server.close()
    server = undefined
  }
}
