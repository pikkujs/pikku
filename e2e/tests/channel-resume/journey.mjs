import { fork } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import WebSocket from 'ws'
import { CorePikkuWebsocket } from '@pikku/websocket'

const directory = await mkdtemp(join(tmpdir(), 'pikku-resume-'))
const key = crypto.randomUUID()
let port = 0
let host
let socket
let client
async function start() {
  host = fork(
    new URL('./server.mjs', import.meta.url),
    [join(directory, 'channels.db'), String(port), process.argv[3] ?? 'ws'],
    {
      execPath: process.argv[3] === 'bun' ? 'bun' : process.execPath,
      // oxlint-disable-next-line node/no-process-env -- only pass the credential to the child
      env: { ...process.env, TEST_KEY: key },
      silent: true,
    }
  )
  host.stderr.pipe(process.stderr)
  const [bound] = await Promise.race([
    once(host, 'message', { signal: AbortSignal.timeout(6000) }),
    once(host, 'exit').then(() => {
      throw new Error('Channel server stopped')
    }),
  ])
  port = bound
}
async function stop() {
  if (!host || host.exitCode != null || host.signalCode) return
  const exit = once(host, 'exit')
  host.kill('SIGKILL')
  await exit
}
const failure = process.argv[2]
const prefix = '\u001epikku:'
let ticket
let pings = 0
const dial = () => {
  socket = new WebSocket('ws://127.0.0.1:' + port + '/test', {
    headers: { authorization: 'Bearer ' + key },
  })
  socket.on('error', () => {})
  socket.on('message', (buffer) => {
    if (!Buffer.isBuffer(buffer)) return
    const data = buffer.toString('utf8')
    if (data.startsWith(prefix + 'ready:'))
      ticket = data.slice((prefix + 'ready:').length)
    if (data === prefix + 'ping') pings++
  })
  return socket
}

// Replay a captured ticket on a separate transport to exercise single-use claims.
async function claim(userId) {
  const peer = new WebSocket(socket.url, {
    headers: { authorization: 'Bearer ' + key, 'x-test-user': userId },
  })
  const next = async () =>
    String(
      (await once(peer, 'message', { signal: AbortSignal.timeout(3000) }))[0]
    )
  try {
    if ((await next()) !== prefix + 'hello' || !ticket)
      throw new Error('Missing handshake')
    peer.send(prefix + 'open:' + ticket)
    if (!(await next()).startsWith(prefix + 'ready:'))
      throw new Error('Missing ready')
    peer.send(JSON.stringify({ action: 'read' }))
    return JSON.parse(await next())
  } finally {
    peer.close()
  }
}
try {
  await start()
  client = new CorePikkuWebsocket(dial(), dial)
  const received = []
  client.subscribe((data) => received.push(data))
  const until = async (predicate) => {
    const end = Date.now() + 6500
    while (Date.now() < end) {
      const match = received.find(predicate)
      if (match) return match
      await wait(20)
    }
    throw new Error(
      'Timed out waiting for channel response ' + JSON.stringify(received)
    )
  }
  await once(socket, 'open')
  client.send({ action: 'remember', value: 42 })
  const first = await until((x) => x.value === 42)
  client.send({ action: 'watch' })
  await until((x) => x.action === 'watch')
  client.send({ action: 'publish' })
  await until((x) => x.observed)
  received.length = 0
  const original = socket
  if (['race', 'expiry', 'leave', 'identity'].includes(failure)) {
    const closed = once(original, 'close')
    if (failure === 'leave') client.close()
    else original.terminate()
    await closed
    client.close()
    if (failure === 'expiry') await wait(5200)
    const claims = await Promise.all(
      failure === 'race'
        ? [claim('alice'), claim('alice')]
        : [claim(failure === 'identity' ? 'bob' : 'alice')]
    )
    const winners = claims.filter(
      (c) => c.channelId === first.channelId && c.value === 42
    )
    const fresh = claims.filter(
      (c) => c.channelId && c.channelId !== first.channelId && c.value == null
    )
    process.stdout.write(
      JSON.stringify({ winners: winners.length, fresh: fresh.length })
    )
  } else {
    if (failure === 'heartbeat') {
      const initial = pings
      for (let i = 0; i < 8; i++) {
        client.send({ action: 'read' })
        await wait(50)
      }
      if (pings !== initial) throw new Error('Busy socket was pinged')
      await wait(400)
      if (pings === initial) throw new Error('Idle socket was never pinged')
      received.length = 0
    }
    if (failure === 'restart') {
      await stop()
      await start()
    } else {
      if (failure === 'revoked') {
        const ack = once(host, 'message', { signal: AbortSignal.timeout(3000) })
        host.send('revoke')
        await ack
      }
      original.terminate()
    }
    const deadline = Date.now() + 6000
    while (socket === original || socket.readyState !== WebSocket.OPEN) {
      if (Date.now() > deadline) throw new Error('Client did not reconnect')
      await wait(20)
    }
    client.send({ action: 'read' })
    const after = await until((x) => x.channelId)
    client.send({ action: 'publish' })
    await until((x) => x.published)
    process.stdout.write(
      JSON.stringify({
        sameId: after.channelId === first.channelId,
        value: after.value ?? null,
        subscribed: received.some((x) => x.observed),
      })
    )
  }
} finally {
  client?.close?.()
  socket?.close()
  await stop()
  await rm(directory, { recursive: true, force: true })
}
