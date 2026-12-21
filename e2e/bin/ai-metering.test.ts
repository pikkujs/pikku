import { test } from 'node:test'
import { once } from 'node:events'
import { createServer } from 'node:http'
import assert from 'node:assert/strict'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { VercelAgentRunner, type LanguageModelEvidence } from '@pikku/ai-vercel'

test('changing a connection on a shared runner isolates authorization, credentials and receipts', async (t) => {
  const calls: [string | undefined, string | undefined, string][] = []
  const server = createServer((req, res) => {
    let json = ''
    req.setEncoding('utf8')
    req.on('data', (part: string) => {
      json += part
    })
    req.on('end', () => {
      const { model } = JSON.parse(json)
      calls.push([req.url, req.headers.authorization, model])
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'x-request-id': model,
      })
      res.end(
        JSON.stringify({
          model,
          created: 123,
          id: 'answer',
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: 'done' },
              finish_reason: 'stop',
            },
          ],
          usage: { prompt_tokens: 2, completion_tokens: 1, total_tokens: 3 },
        })
      )
    })
  })
  server.listen(0, '127.0.0.1')
  t.after(() => server.close())
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const origin = 'http://127.0.0.1:' + address.port
  const root = new VercelAgentRunner({}, (apiKey) => {
    const provider = createOpenAICompatible({
      name: 'fixture',
      apiKey,
      baseURL: origin + (apiKey === 'local' ? '/offline' : '/account') + '/v1',
    })
    return { selected: (model: string) => provider.chatModel(model) }
  })
  const receipts = new Map<string, LanguageModelEvidence[]>()
  async function ask(account: string, key: string) {
    const runner = root.withApiKey(key).withMetering({
      async authorize() {
        if (account === 'blocked') throw new Error('denied')
        return {
          async settle(evidence) {
            const entries = receipts.get(account) ?? []
            entries.push(evidence)
            receipts.set(account, entries)
          },
        }
      },
    })
    return runner.run({
      model: 'selected/' + account,
      messages: [
        { role: 'user', id: '1', content: 'test', createdAt: new Date() },
      ],
      instructions: '',
      tools: [],
      toolChoice: 'none',
      maxSteps: 1,
    })
  }
  await ask('alpha', 'first')
  await Promise.all([ask('alpha', 'rotated'), ask('beta', 'local')])
  await assert.rejects(ask('blocked', 'first'), /denied/)
  await assert.rejects(ask('alpha', ''), /Unknown AI provider/)
  assert.deepEqual(
    calls.sort((a, b) => a.join().localeCompare(b.join())),
    [
      ['/account/v1/chat/completions', 'Bearer first', 'alpha'],
      ['/account/v1/chat/completions', 'Bearer rotated', 'alpha'],
      ['/offline/v1/chat/completions', 'Bearer local', 'beta'],
    ]
  )
  assert.equal(receipts.get('alpha')?.length, 2)
  assert.equal(receipts.get('beta')?.length, 1)
  for (const [account, entries] of receipts)
    for (const e of entries) {
      assert.equal(e.providerRequestId, account)
      assert.equal(e.outcome, 'completed')
    }
})
