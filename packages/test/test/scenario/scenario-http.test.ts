import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { postScenarioJson } from '../../src/scenario/pikku-scenario-service.js'

describe('postScenarioJson', () => {
  test('reports a refusal as data instead of throwing', async () => {
    let sent: { url: string; init?: RequestInit } | undefined
    const response = await postScenarioJson<{ error: string }>(
      'http://api.test/rpc',
      {
        body: { a: 1 },
        headers: { 'x-test': '1' },
        fetch: (async (url: string, init?: RequestInit) => {
          sent = { url, init }
          return new Response(JSON.stringify({ error: 'nope' }), {
            status: 403,
          })
        }) as typeof fetch,
      }
    )
    assert.equal(response.status, 403)
    assert.equal(response.ok, false)
    assert.deepEqual(response.body, { error: 'nope' })
    assert.equal(sent?.init?.method, 'POST')
    assert.equal(sent?.init?.body, '{"a":1}')
    assert.deepEqual(sent?.init?.headers, {
      'content-type': 'application/json',
      'x-test': '1',
    })
  })

  test('keeps an HTML error page readable and sends no body when none is given', async () => {
    const response = await postScenarioJson('http://api.test/x', {
      fetch: (async (_url: string, init?: RequestInit) => {
        assert.equal(init?.body, undefined)
        return new Response('<h1>bad gateway</h1>', { status: 502 })
      }) as typeof fetch,
    })
    assert.equal(response.status, 502)
    assert.equal(response.body, '<h1>bad gateway</h1>')
  })
})
