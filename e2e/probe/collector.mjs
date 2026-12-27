import { createServer } from 'node:http'
import { once } from 'node:events'

// The real Vercel runner owns tool execution, approvals, persistence and scoring.
// Only the model is local. One tool round, followed by a fixed answer.
function localProvider() {
  let sequence = 0
  let visit = 0
  return (body, res) => {
    const id = ++sequence
    const edit = body.messages.some((m) => m.content === 'Rename customer')
    const wanted = edit
      ? ['renameCustomer']
      : ['listProjects', 'listCustomers', 'projectHelper']
    const tool = body.tools?.find((t) => wanted.includes(t.function.name))
    const name = tool?.function.name
    const args = edit
      ? { customerId: 'cus_ada', name: 'Probe Rename' }
      : name === 'projectHelper'
        ? { message: 'List projects' }
        : {}
    const call = tool && !body.messages.some((m) => m.role === 'tool')
    let content = 'Probe reply.'
    if (body.response_format) {
      const action = JSON.stringify(body.response_format).includes('rpcName')
      content = JSON.stringify(
        action
          ? [
              { kind: 'describe', rpcName: 'listProjects' },
              { kind: 'call', rpcName: 'listProjects', args: '{}' },
              { kind: 'complete', summary: 'Listed projects.' },
            ][visit++ % 3]
          : { score: 1, reason: 'Project information retrieved.' }
      )
    }
    const message = call
      ? {
          role: 'assistant',
          content: null,
          tool_calls: [
            {
              index: 0,
              id: 'call-' + id,
              type: 'function',
              function: { name, arguments: JSON.stringify(args) },
            },
          ],
        }
      : { role: 'assistant', content }
    const choice = {
      index: 0,
      finish_reason: call ? 'tool_calls' : 'stop',
      [body.stream ? 'delta' : 'message']: message,
    }
    const data = JSON.stringify({
      id: 'chatcmpl-probe-' + id,
      created: Math.floor(Date.now() / 1000),
      model: body.model,
      choices: [choice],
      usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 },
    })
    res.setHeader(
      'content-type',
      body.stream ? 'text/event-stream' : 'application/json'
    )
    res.end(body.stream ? 'data: ' + data + '\n\ndata: [DONE]\n\n' : data)
  }
}

export async function collect() {
  const model = localProvider()
  const exports = { traces: [], metrics: [], logs: [] }
  const deliveries = []
  const directory = []
  const handle = async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const raw = Buffer.concat(chunks)
    if (req.url === '/v1/chat/completions') return model(JSON.parse(raw), res)
    if (req.url === '/rpc/directoryRoles') {
      directory.push({
        method: req.method,
        contract: req.headers['x-pikku-remote-contract'],
        parent: req.headers.traceparent,
        data: JSON.parse(raw),
      })
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ roles: ['external'], transport: 'rpc' }))
      return
    }
    if (req.url === '/delivery') {
      deliveries.push({
        event: req.headers['x-pikku-event'],
        data: JSON.parse(raw),
      })
      res.end()
      return
    }
    const type = req.url.match(/^\/v1\/(logs|traces|metrics)$/)?.[1]
    if (
      !type ||
      !req.headers['content-type']?.includes('application/x-protobuf') ||
      !raw.length
    ) {
      res.writeHead(400).end()
      return
    }
    exports[type].push(raw)
    res.setHeader('content-type', 'application/x-protobuf')
    res.end()
  }
  const server = createServer((req, res) => {
    void handle(req, res)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    url: 'http://127.0.0.1:' + server.address().port,
    exports,
    deliveries,
    directory,
    close() {
      server.close()
      server.closeAllConnections()
    },
  }
}
