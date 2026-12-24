import assert from 'node:assert/strict'
import { createServer, type AddressInfo, type Socket } from 'node:net'
import { describe, test } from 'node:test'
import { openCluster } from '../src/redis-ai-gateway-cache-service.js'

const bulk = (value: string) => `$${Buffer.byteLength(value)}\r\n${value}\r\n`

/** One node owning every slot, whose cluster reports itself down at first. */
async function clusterNode(failedChecks: number) {
  const sockets = new Set<Socket>()
  let checks = 0
  let port = 0
  const reply = ([name, sub]: string[]) => {
    if (name === 'info') return bulk('loading:0\r\ncluster_enabled:1\r\n')
    if (name === 'cluster' && sub === 'info') {
      checks += 1
      return bulk(`cluster_state:${checks > failedChecks ? 'ok' : 'fail'}\r\n`)
    }
    if (name === 'cluster' && sub === 'slots') {
      const node = `*3\r\n${bulk('127.0.0.1')}:${port}\r\n${bulk('a'.repeat(40))}`
      return `*1\r\n*3\r\n:0\r\n:16383\r\n${node}`
    }
    if (name === 'hello') return "-ERR unknown command 'HELLO'\r\n"
    return '+OK\r\n'
  }
  const server = createServer((socket) => {
    sockets.add(socket)
    socket.on('error', () => {})
    socket.on('close', () => sockets.delete(socket))
    let buffer = ''
    socket.on('data', (data) => {
      buffer += data.toString()
      while (buffer.startsWith('*')) {
        const parts = buffer.split('\r\n')
        const count = Number(parts[0]!.slice(1))
        if (parts.length < 2 + count * 2) return
        const args = Array.from({ length: count }, (_, i) =>
          parts[2 + i * 2]!.toLowerCase()
        )
        buffer = parts.slice(1 + count * 2).join('\r\n')
        socket.write(reply(args))
      }
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port
  return {
    url: `redis://127.0.0.1:${port}`,
    checks: () => checks,
    close: () => {
      for (const socket of sockets) socket.destroy()
      server.close()
    },
  }
}

describe('opening a gateway cluster that is not ready', () => {
  test('starts once the cluster recovers', { timeout: 10_000 }, async () => {
    const node = await clusterNode(2)
    try {
      const cluster = await openCluster([node.url], node.url, 8_000)
      assert.equal(cluster.status, 'ready')
      assert.equal(node.checks(), 3)
      cluster.disconnect()
    } finally {
      node.close()
    }
  })

  test('gives up when it never does', { timeout: 10_000 }, async () => {
    const node = await clusterNode(Infinity)
    try {
      await assert.rejects(
        openCluster([node.url], node.url, 500),
        /cluster did not become ready/
      )
    } finally {
      node.close()
    }
  })
})
