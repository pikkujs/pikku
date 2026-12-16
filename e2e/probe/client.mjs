import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'

export async function until(label, read, timeout = 12000) {
  const end = Date.now() + timeout
  do {
    const value = await read()
    if (value) return value
    await sleep(100)
  } while (Date.now() < end)
  throw new Error('Timed out waiting for ' + label)
}

export async function client(url, token, operator) {
  const headers = { 'x-pikku-studio': token }
  const privileged = { authorization: 'Bearer ' + operator }
  async function request(
    path,
    data,
    { as = headers, status = 200, raw = false } = {}
  ) {
    const res = await fetch(url + path, {
      headers: { ...as, 'content-type': 'application/json' },
      method: data === undefined ? 'GET' : 'POST',
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(15000),
    })
    if (res.status !== status)
      throw new Error(
        path +
          ' returned ' +
          res.status +
          ' expected ' +
          status +
          ' ' +
          (await res.text()).slice(0, 200)
      )
    if (raw) return res
    const body = await res.text()
    return body ? JSON.parse(body) : null
  }
  async function rpc(rpcName, data = {}, options) {
    return request('/rpc/' + rpcName, { rpcName, data }, options)
  }
  const snapshot = () => request('/otlp/runs/snapshot')
  const events = []
  const abort = new AbortController()
  const stream = await fetch(url + '/otlp/runs/stream', {
    headers,
    signal: abort.signal,
  })
  assert.equal(stream.status, 200)
  // Subscribe first, like Studio. The response stream buffers live frames
  // during the snapshot request. Discard only those covered by its cursor.
  const baseline = await snapshot().catch((error) => {
    abort.abort()
    throw error
  })
  let streamError
  const read = (async () => {
    let buffer = ''
    const decoder = new TextDecoder()
    for await (const chunk of stream.body) {
      buffer += decoder.decode(chunk, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop()
      for (const line of lines) {
        if (!line.startsWith('data:')) continue
        const batch = JSON.parse(line.slice(5))
        assert.equal(batch.v, 1)
        for (const e of batch.events) {
          if (e.seq <= baseline.seq) continue
          assert.equal(
            e.seq,
            baseline.seq + events.length + 1,
            'Gap or duplicate in SSE'
          )
          events.push(e)
        }
      }
    }
  })().catch((error) => {
    if (!abort.signal.aborted) streamError = error
  })
  const hop = (name, outcome = 'ok', from = 0) =>
    until(name + ' ' + outcome, () => {
      if (streamError) throw streamError
      return events
        .slice(from)
        .find(
          (e) =>
            e.type === 'run.hop' &&
            e.phase === 'end' &&
            e.functionId === name &&
            e.outcome === outcome
        )
    })
  return {
    url,
    headers,
    privileged,
    request,
    rpc,
    snapshot,
    baseline,
    events,
    hop,
    async close() {
      abort.abort()
      await read
      if (streamError) throw streamError
    },
  }
}
