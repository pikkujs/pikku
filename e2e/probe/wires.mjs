import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { until } from './client.mjs'

async function send({ url, headers }, path, message) {
  const ws = new WebSocket(url.replace('http:', 'ws:') + '/live/' + path, {
    headers,
  })
  try {
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(path + ' did not reply')),
        4500
      )
      function end(fn, value) {
        clearTimeout(timer)
        fn(value)
      }
      ws.onopen = () =>
        message ? ws.send(JSON.stringify(message)) : end(resolve, true)
      ws.onmessage = (e) => end(resolve, JSON.parse(e.data))
      ws.onerror = () => end(reject, new Error('WebSocket failure ' + path))
    })
  } finally {
    ws.close()
  }
}

async function roomSubscription(api, text) {
  const socket = new WebSocket(api.url.replace('http:', 'ws:') + '/live/room', {
    headers: api.headers,
  })
  const messages = []
  const start = api.events.length
  try {
    socket.onmessage = (event) => messages.push(JSON.parse(event.data))
    await until('room subscriber', () => socket.readyState === WebSocket.OPEN)
    socket.send(JSON.stringify({ action: 'follow' }))
    await api.hop('followTeamRoom', 'ok', start)
    assert.equal(
      (await send(api, 'room', { action: 'say', text })).echoed,
      text
    )
    await until('published room message', () => messages.length >= 2)
    // The routing acknowledgement contains the action, never the private topic.
    assert.deepEqual(messages, [{ action: 'follow' }, { text }])
    socket.send(JSON.stringify({ action: 'revision' }))
    const call = await until('client capability request', () => messages[2])
    assert.equal(call.action, 'pikku-rpc-request')
    assert.equal(call.funcName, 'roomRevision')
    const revision = 41
    socket.send(
      JSON.stringify({
        action: 'pikku-rpc-response',
        id: call.id,
        ok: true,
        result: { revision },
      })
    )
    await until('client capability response', () => messages[3])
    assert.deepEqual(messages[3], { action: 'revision', revision })
    const request = await api.hop('readRoomRevision', 'ok', start)
    const reply = await api.hop('roomRevision', 'ok', start)
    assert.equal(reply.kind, 'client')
    assert.equal(reply.traceId, request.traceId)
    assert.equal(call.traceparent.split('-')[2], reply.spanId)
  } finally {
    socket.close()
  }
}

async function mcp({ request, headers }, marker) {
  let id = 0
  async function send(method, params, notify = false) {
    const res = await request(
      '/mcp',
      { jsonrpc: '2.0', id: notify ? undefined : ++id, method, params },
      {
        raw: true,
        status: notify ? 202 : 200,
        as: { ...headers, accept: 'application/json, text/event-stream' },
      }
    )
    const text = await res.text()
    if (notify) return
    const reply = JSON.parse(
      text
        .split('\n')
        .find((line) => line.startsWith('data: '))
        .slice(6)
    )
    assert.equal(reply.id, id)
    assert.equal(reply.error, undefined)
    return reply.result
  }
  await send('initialize', {
    protocolVersion: '2025-03-26',
    capabilities: {},
    clientInfo: { name: 'probe', version: '1' },
  })
  await send('notifications/initialized', {}, true)
  assert(
    (await send('tools/list', {})).tools.some(
      (t) => t.name === 'echoProbeMarker'
    )
  )
  const result = await send('tools/call', {
    name: 'echoProbeMarker',
    arguments: { marker },
  })
  assert.equal(result.isError, false)
  assert.equal(result.content[0].text, marker)
  const uri = 'probe://agency/status'
  assert(
    (await send('resources/list', {})).resources.some((r) => r.uri === uri)
  )
  const resource = await send('resources/read', { uri })
  assert.equal(resource.contents[0].text, 'Studio Probe')
  assert(
    (await send('prompts/list', {})).prompts.some(
      (p) => p.name === 'echoMarker'
    )
  )
  const prompt = await send('prompts/get', {
    name: 'echoMarker',
    arguments: { marker },
  })
  assert.equal(prompt.messages[0].content.text, 'Echo ' + marker)
}

export async function transports(api, sink) {
  const { request, rpc, events, hop } = api
  const text = crypto.randomUUID()
  const reply = await send(api, 'team-relay', { text })
  if (reply.error)
    throw new Error('Messaging ' + reply.errorName + ' ' + reply.error)
  assert.equal(reply.text, text)
  await roomSubscription(api, text)
  const roles = ['partner', 'designer', 'bookkeeper']
  assert.deepEqual((await request('/probe/directory/roles')).roles, roles)
  assert.deepEqual(
    (await send(api, 'directory', { action: 'roles' })).roles,
    roles
  )
  assert.deepEqual((await rpc('directory:directoryRoles')).roles, roles)
  const before = events.length
  assert.deepEqual(await rpc('partnerDirectory:directoryRoles'), {
    roles: ['external'],
    transport: 'rpc',
  })
  const remote = await hop('partnerDirectory:directoryRoles', 'ok', before)
  assert.equal(sink.directory.length, 1)
  const [partner] = sink.directory
  assert.equal(partner.method, 'POST')
  assert.equal(partner.contract, '1')
  assert.deepEqual(partner.data, { rpcName: 'directoryRoles', data: {} })
  assert.equal(partner.parent?.split('-')[1], remote.traceId)
  assert.equal(partner.parent?.split('-')[2], remote.spanId)
  assert.equal(remote.kind, 'client')
  const paused = (await rpc('probeProjectHealth', { projectKey: 'prj_site' }))
    .verdict
  assert.equal(paused.status, 'attention')
  assert.equal(paused.sentence, 'Portfolio site is paused.')
  assert.equal(paused.score, 0.5)
  const active = (await rpc('probeProjectHealth', { projectKey: 'prj_menu' }))
    .verdict
  assert.equal(active.status, 'quiet')
  assert.equal(active.score, 0)
  assert.equal(
    (await send(api, 'board', { action: 'watch', projectId: 'prj_menu' }))
      .watching,
    'prj_menu'
  )
  await send(api, 'status')
  const handler = await hop('relayProbeMessage')
  const transport = await hop('messaging__team-relay__message')
  assert.equal(handler.traceId, transport.traceId)
  assert.notEqual(handler.spanId, transport.spanId)
  await hop('watchProject')
  await hop('sayInRoom')
  await hop('onBoardDisconnect')
  await mcp(api, text)
  const data = { taskId: 'tsk_2', title: text, dueAt: new Date().toISOString() }
  assert.equal((await rpc('emitOverdueTask', data)).taskId, data.taskId)
  await hop('onTaskOverdue')
  for (const [type, payload, name] of [
    [
      'payment.received',
      { invoiceId: 'inv_1006', amountCents: 1200 },
      'onPaymentReceived',
    ],
    ['task.overdue', data, 'onTaskOverdue'],
  ]) {
    const from = events.length
    const receipt = await request(
      '/webhooks/bank',
      { type, data: payload, id: crypto.randomUUID() },
      { as: {} }
    )
    assert.equal(receipt.received, 1)
    const receive = await hop('bankWebhookReceive', 'ok', from)
    const envelope = await hop('http:post:/webhooks/bank', 'ok', from)
    assert.equal(receive.traceId, envelope.traceId)
    assert.equal(receive.parentSpanId, envelope.spanId)
    assert.notEqual(receive.spanId, envelope.spanId)
    await hop(name, 'ok', from)
  }
  assert.equal(
    (await rpc('getCollectionInvoice', { id: 'inv_1006' })).row.status,
    'paid'
  )
  await request('/webhooks/resend', {}, { as: {}, status: 401, raw: true })
  const timestamp = String(Math.floor(Date.now() / 1000))
  const delivery = { type: 'email.delivered', data: { email_id: text } }
  const signature = createHmac('sha256', Buffer.from(api.hookSecret, 'base64'))
    .update(text + '.' + timestamp + '.' + JSON.stringify(delivery))
    .digest('base64')
  const signed = {
    'svix-id': text,
    'svix-timestamp': timestamp,
    'svix-signature': 'v1,' + signature,
  }
  // The installed addon is session protected even for signed deliveries.
  await request('/webhooks/resend', delivery, {
    as: signed,
    status: 401,
    raw: true,
  })
  const beforeDelivery = events.length
  const response = await request('/webhooks/resend', delivery, {
    as: { ...api.privileged, ...signed },
  })
  // No local trigger subscribes to email.delivered.
  assert.equal(response.received, 0)
  const receiver = await hop(
    'resend:resendWebhookReceive',
    'ok',
    beforeDelivery
  )
  const envelope = await hop('http:post:/webhooks/resend', 'ok', beforeDelivery)
  assert.equal(receiver.traceId, envelope.traceId)
  assert.equal(receiver.parentSpanId, envelope.spanId)
  assert.notEqual(receiver.spanId, envelope.spanId)
  const hooks = ['task.done', 'project.closed', 'invoice.paid']
  for (const event of hooks) {
    const { jobId } = await rpc('sendAgencyWebhook', {
      url: sink.url + '/delivery',
      event,
      id: text,
    })
    assert(jobId)
    await until(event, () =>
      sink.deliveries.some(
        (d) => d.event === event && Object.values(d.data).includes(text)
      )
    )
  }
  await rpc('sendAgencyWebhook', {
    url: api.url + '/hooks/inbox',
    event: 'task.done',
    id: text,
  })
  await hop('hookInbox')
}

export async function automation({ request, rpc, events, hop, baseline }) {
  const from = events.length
  assert.equal(
    (
      await rpc('queueAgencyWork', {
        reminders: ['tsk_2'],
        customers: ['cus_bram', 'cus_chiara'],
        articles: ['art_hello'],
      })
    ).queued,
    4
  )
  for (const worker of [
    'sendTaskReminder',
    'syncCustomerToCrm',
    'renderArticleThumbnail',
  ])
    await hop(worker, 'ok', from)
  assert.equal(
    (
      await rpc('queueWorkflowStarts', {
        starts: [{ name: 'weeklyDigest', input: {} }],
      })
    ).queued,
    1
  )
  await hop('startQueuedWorkflow', 'ok', from)
  await hop('logDigest', 'ok', from)
  const marker = crypto.randomUUID()
  const visit = await request('/probe/echo', { marker }, { raw: true })
  assert.equal(visit.headers.get('x-probe-group'), 'telemetry')
  const echoed = await visit.json()
  assert.equal(echoed.marker, marker)
  // Graph workflows complete without a result. Verify both steps and the
  // persisted output rather than accepting a successful HTTP status alone.
  const beforeGraph = events.length
  await request('/workflow/recordVisit/run', { data: echoed })
  const graphSteps = await until('recordVisit echo and record', () => {
    const steps = events
      .slice(beforeGraph)
      .filter(
        (e) =>
          e.type === 'run.hop' &&
          e.phase === 'end' &&
          e.attributes['pikku.workflow.name'] === 'recordVisit' &&
          e.attributes['pikku.workflow.step']
      )
    return steps.length >= 2 && steps
  })
  assert.deepEqual(
    graphSteps.map((step) => step.functionId),
    ['probeEcho', 'probeTrack']
  )
  const graphId = graphSteps[0].attributes['pikku.workflow.run_id']
  assert(graphId)
  assert(
    graphSteps.every(
      (step) =>
        step.outcome === 'ok' &&
        step.attributes['pikku.workflow.run_id'] === graphId
    )
  )
  await until('recordVisit stored marker', async () => {
    const { events } = await rpc('probeStoredEvents', { marker })
    return events.some(
      (event) =>
        event.source === 'server' &&
        JSON.parse(event.props).path === '/server/' + marker
    )
  })
  assert(
    (
      await request('/workflow/onboardCustomer/run', {
        data: { customerId: 'cus_ada' },
      })
    ).projectId
  )
  async function workflow(name, data) {
    const route = '/workflow/' + name
    const { runId } = await request(route + '/start', { data })
    assert(runId)
    const path = route + '/status/' + runId
    const status = async (expected) =>
      until(name + ' ' + expected, async () => {
        const record = await request(path)
        assert.equal(record.id, runId)
        return record.status === expected && record
      })
    return { path, status, runId }
  }
  await (
    await workflow('onboardCustomer', { customerId: 'cus_bram' })
  ).status('completed')
  const approval = await workflow('invoiceApproval', { invoiceId: 'inv_1004' })
  await approval.status('suspended')
  const streams = ['/stream', '/stream/full'].map(async (suffix) => {
    const res = await request(approval.path + suffix, undefined, { raw: true })
    assert.match(res.headers.get('content-type'), /text\/event-stream/)
    const body = await res.text()
    assert.match(body, /completed/)
  })
  const reason = 'A partner approves the invoice'
  assert(
    (
      await request('/workflow/invoiceApproval/approve/' + approval.runId, {
        reason,
        decision: { approve: true },
      })
    ).ok
  )
  await approval.status('completed')
  await Promise.all(streams)
  assert.equal(
    (await rpc('getCollectionInvoice', { id: 'inv_1004' })).row.status,
    'paid'
  )
  await (
    await workflow('closeProject', { projectId: 'prj_menu' })
  ).status('completed')
  await (
    await workflow('closeProject', { projectId: 'prj_trial' })
  ).status('failed')
  await hop('raiseFinalInvoice', 'error', from)
  assert(
    !events.some((e) =>
      ['WorkflowSuspendedException', 'WorkflowAsyncException'].includes(
        e.errorName
      )
    )
  )
  const startup = baseline.recent.flatMap((r) => r.hops)
  for (const fn of [
    'heartbeat',
    'startWeeklyDigest',
    'chaseOverdueTasks',
    'tidyDraftInvoices',
    'probeEcho',
  ])
    assert(
      startup.some((h) => h.functionId === fn),
      fn + ' missing at startup'
    )
}

async function stream(res) {
  const text = await res.text()
  const records = text
    .split('\n')
    .filter((line) => line.startsWith('data: '))
    .map((line) => JSON.parse(line.slice(6)))
  assert(!records.some((e) => e.type === 'RUN_ERROR'), text.slice(-260))
  assert(
    records.some((e) => e.type === 'RUN_FINISHED'),
    text.slice(-260)
  )
  return records
}

export async function agents({ request, rpc, hop }, sink, db) {
  const threadId = crypto.randomUUID(),
    resourceId = 'studio'
  const details = { threadId, resourceId }
  const submit = (agent, message, thread = crypto.randomUUID()) =>
    request('/rpc/agent/' + agent, { threadId: thread, resourceId, message })
  const reply = await submit('projectHelper', 'List projects', threadId)
  assert.equal(reply.result, 'Probe reply.')
  await hop('listProjects', 'ok')
  assert(
    (await rpc('getAgentThreads', { resourceId })).some(
      (t) => t.id === threadId
    )
  )
  assert(
    (await rpc('getAgentThreadRuns', details)).some(
      (r) => r.runId === reply.runId
    )
  )
  assert(
    (await rpc('getAgentThreadMessages', details)).some(
      (m) => m.role === 'tool'
    )
  )
  const scores = async (runId, names) =>
    until('scores ' + names, () => {
      const rows = db
        .query('SELECT scorer_name,score FROM agent_run_score WHERE run_id=?')
        .all(runId)
      return names.every((name) =>
        rows.some((row) => row.scorer_name === name && row.score === 1)
      )
    })
  await scores(reply.runId, ['answersFromTools', 'staysOnProjects'])
  const customer = await submit('customerDesk', 'List customers')
  await scores(customer.runId, ['shortReplies'])
  for (const path of ['/probe/ask', '/probe/ask/stream']) {
    const data = {
      threadId: crypto.randomUUID(),
      resourceId,
      message: 'List projects',
    }
    if (path.endsWith('/stream')) {
      // SSE commits its response headers before the session middleware runs.
      const refused = await request(path, data, { as: {}, raw: true })
      const records = (await refused.text())
        .split('\n')
        .filter((line) => line.startsWith('data: '))
        .map((line) => JSON.parse(line.slice(6)))
      assert.deepEqual(
        records.map((event) => event.type),
        ['error', 'done']
      )
      assert.match(records[0].errorText, /session missing/i)
      await stream(await request(path, data, { raw: true }))
    } else {
      await request(path, data, { as: {}, status: 401, raw: true })
      const response = await request(path, data)
      assert(response.runId)
      assert.equal(response.result, 'Probe reply.')
    }
  }
  for (const path of [
    '/rpc/agent/customerDesk/approve',
    '/rpc/agent/customerDesk/resume',
    '/probe/desk/approve',
    '/probe/desk/resume',
  ]) {
    const method = path.split('/').at(-1)
    const suspended = await submit('customerDesk', 'Rename customer')
    assert.equal(suspended.status, 'suspended')
    assert.equal(
      suspended.pendingApprovals[0].reason,
      'Rename customer cus_ada to Probe Rename'
    )
    const decision = {
      toolCallId: suspended.pendingApprovals[0].toolCallId,
      approved: method === 'approve',
    }
    const runId = suspended.runId
    if (method === 'approve') {
      assert.equal(
        (await request(path, { runId, approvals: [decision] })).runId,
        runId
      )
      assert.equal(
        (await rpc('getCollectionCustomer', { id: 'cus_ada' })).row.name,
        'Probe Rename'
      )
    } else
      await stream(await request(path, { runId, ...decision }, { raw: true }))
  }
  await stream(
    await request(
      '/rpc/agent/projectHelper/stream',
      { threadId: crypto.randomUUID(), resourceId, message: 'List projects' },
      { raw: true }
    )
  )
  assert.equal(
    (await submit('triageAgent', 'Who knows about projects?')).result,
    'Probe reply.'
  )
  await rpc('deleteAgentThread', details)
  assert(
    !(await rpc('getAgentThreads', { resourceId })).some(
      (t) => t.id === threadId
    )
  )
}

export async function visits({ rpc, privileged }) {
  const asOperator = (name, data) => rpc(name, data, { as: privileged })
  for (const virtualUserId of [
    'partner',
    'designer',
    'bookkeeper',
    'visitor',
  ]) {
    await visit(virtualUserId, asOperator)
  }
}

async function visit(virtualUserId, asOperator) {
  await asOperator('setVirtualUserSchedule', { virtualUserId, enabled: false })
  const schedules = await asOperator('listVirtualUserSchedules', {})
  assert(
    schedules.schedules.some(
      (s) => s.virtualUserId === virtualUserId && !s.enabled
    )
  )
  const { runId } = await asOperator('runVirtualUser', {
    virtualUserId,
    seed: 42,
    goals: ['List projects'],
    budget: { steps: 4, mutations: 2, durationMs: 10000 },
  })
  const run = await until('virtual user completion', async () => {
    const result = await asOperator('getVirtualUserRun', { runId })
    if (result.status === 'failed')
      throw new Error(JSON.stringify(result).slice(-470))
    return result.status === 'completed' && result
  })
  assert.equal(run.seed, 42)
  assert(
    (await asOperator('listVirtualUserRuns', { virtualUserId })).runs.some(
      (r) => r.runId === runId
    )
  )
  const { steps } = await asOperator('getVirtualUserRunSteps', { runId })
  if (!steps.length) console.log('Visit', JSON.stringify(run).slice(0, 480))
  assert(
    steps.some((step) => JSON.stringify(step).includes('listProjects')),
    JSON.stringify(steps).slice(0, 320)
  )
}
