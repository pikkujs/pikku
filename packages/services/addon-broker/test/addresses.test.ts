import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  createServer,
  request as httpRequest,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http'
import type { AddressInfo } from 'node:net'
import type { RequestOptions } from 'node:https'
import { addressKind, NotSent, publicFetch } from '../dist/addresses.js'

test('only public addresses count as public', () => {
  for (const address of ['8.8.8.8', '172.32.0.1', '2606:4700::1111'])
    assert.equal(addressKind(address), 'public', address)
  for (const address of [
    '0.0.0.0',
    '10.1.2.3',
    '100.64.0.1',
    '127.0.0.1',
    '172.16.0.1',
    '192.168.1.1',
    '224.0.0.1',
    '255.255.255.255',
    '::1',
    'fc00::1',
    'ff02::1',
    '2001:db8::1',
    'not an address',
  ])
    assert.equal(addressKind(address), 'private', address)
  for (const address of [
    '169.254.169.254',
    '100.100.100.200',
    '168.63.129.16',
    'fe80::1',
    'fd00:ec2::254',
    'fd00:ec2::23',
    '64:ff9b::a9fe:a9fe',
    '2002:a9fe:a9fe::',
    '::ffff:169.254.169.254',
    '::ffff:a9fe:a9fe',
  ])
    assert.equal(addressKind(address), 'closed', address)
})

let server: Server
let received: { path?: string; host?: string; body: string } | undefined
before(async () => {
  server = createServer((request, response) => {
    void respond(request, response)
  })
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready))
})
async function respond(request: IncomingMessage, response: ServerResponse) {
  let body = ''
  for await (const chunk of request) body += chunk
  received = { path: request.url, host: request.headers.host, body }
  if (request.url === '/moved')
    return response.writeHead(302, { location: 'http://127.0.0.1/' }).end()
  if (request.url === '/empty') return response.writeHead(204).end()
  if (request.url === '/silent') return
  if (request.url === '/packed')
    return response.writeHead(200, { 'content-encoding': 'gzip' }).end('x')
  if (request.url === '/cut') {
    response.writeHead(200, { 'content-length': '50' }).write('half')
    return setTimeout(() => response.destroy(), 20)
  }
  if (request.url === '/switch')
    return request.socket.end(
      'HTTP/1.1 101 Switching Protocols\r\nconnection: upgrade\r\nupgrade: x\r\n\r\n'
    )
  if (request.url === '/large') return response.end('x'.repeat(200))
  response.writeHead(200, { 'content-type': 'application/json' })
  response.end('{"ok":true}')
}
after(() => server.close())

// Records where the connection would go, then uses the local plain server.
function local(addresses: string[], privateHosts?: string[]) {
  const connections: RequestOptions[] = []
  const send = publicFetch({
    privateHosts,
    maxBytes: 100,
    resolve: async () => addresses,
    connect: ((options: RequestOptions, answer: never) => {
      connections.push(options)
      const { port } = server.address() as AddressInfo
      return httpRequest({ ...options, host: '127.0.0.1', port }, answer)
    }) as never,
  })
  return { send, connections }
}

test('connects to the address it checked and keeps the name', async () => {
  const { send, connections } = local(['93.184.216.34'])
  const response = await send('https://api.example.com/a?b=c', {
    method: 'POST',
    body: '{"a":"é"}',
    headers: { authorization: 'Bearer key' },
  })
  assert.deepEqual(await response.json(), { ok: true })
  assert.deepEqual(received, {
    path: '/a?b=c',
    host: 'api.example.com',
    body: '{"a":"é"}',
  })
  assert.equal(connections.length, 1)
  assert.equal(connections[0].host, '93.184.216.34')
  assert.equal(connections[0].servername, 'api.example.com')
  assert.equal(Number(connections[0].port), 443)
})

test('refuses private addresses before connecting', async () => {
  for (const addresses of [
    ['10.0.0.1'],
    ['8.8.8.8', '127.0.0.1'],
    ['169.254.169.254'],
    [],
  ]) {
    const { send, connections } = local(addresses)
    await assert.rejects(send('https://api.example.com/', {}), NotSent)
    assert.equal(connections.length, 0)
  }
  const { send, connections } = local(['8.8.8.8'])
  for (const url of [
    'http://api.example.com/',
    'https://user:word@api.example.com/',
    'https://127.0.0.1/',
    'https://2130706433/',
    'https://[::1]/',
    'https://[::ffff:127.0.0.1]/',
  ])
    await assert.rejects(send(url, {}), NotSent, url)
  assert.equal(connections.length, 0)
})

test('configuration can open one private host and port, never metadata', async () => {
  const allowed = ['search.home:9200']
  const home = local(['192.168.1.5'], allowed)
  assert.equal((await home.send('https://search.home:9200/', {})).status, 200)
  await assert.rejects(home.send('https://search.home/', {}), NotSent)
  await assert.rejects(home.send('https://other.home:9200/', {}), NotSent)
  const metadata = local(['169.254.169.254'], allowed)
  await assert.rejects(metadata.send('https://search.home:9200/', {}), NotSent)
  assert.equal(home.connections.length, 1)
  assert.equal(metadata.connections.length, 0)
})

test('never follows a redirect and bounds the answer', async () => {
  const { send, connections } = local(['8.8.8.8'])
  await assert.rejects(send('https://a.example.com/moved', {}), /redirect/)
  await assert.rejects(send('https://a.example.com/large', {}), /too large/)
  assert.equal((await send('https://a.example.com/empty', {})).status, 204)
  assert.equal(connections.length, 3)
})

test(
  'an answer that never completes is an error',
  { timeout: 5000 },
  async () => {
    const { send } = local(['8.8.8.8'])
    const signal = AbortSignal.timeout(200)
    await assert.rejects(send('https://a.example.com/silent', { signal }))
    await assert.rejects(send('https://a.example.com/switch', {}))
    await assert.rejects(send('https://a.example.com/cut', {}))
    await assert.rejects(send('https://a.example.com/packed', {}), /encoding/)
  }
)

test('a request without a time limit gets one', async () => {
  const { timeout } = AbortSignal
  const limits: number[] = []
  AbortSignal.timeout = (ms) => {
    limits.push(ms)
    return AbortSignal.abort()
  }
  try {
    const { send } = local(['8.8.8.8'])
    await assert.rejects(send('https://a.example.com/', {}), NotSent)
  } finally {
    AbortSignal.timeout = timeout
  }
  assert.deepEqual(limits, [30_000])
})

test('a slow name lookup does not outlast the time limit', async () => {
  const send = publicFetch({ resolve: () => new Promise(() => {}) })
  await assert.rejects(
    send('https://a.example.com/', { signal: AbortSignal.timeout(20) }),
    NotSent
  )
})

test('a cancelled request is not sent', async () => {
  const { send, connections } = local(['8.8.8.8'])
  await assert.rejects(
    send('https://a.example.com/', { signal: AbortSignal.abort() })
  )
  assert.equal(connections.length, 0)
})
