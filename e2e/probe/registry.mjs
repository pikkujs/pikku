import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { decodeTraces } from '@pikku/test'
import { until } from './client.mjs'

// A new wiring must have a test before it can silently join the sample app.
export async function verifySurface(dir, { baseline, events, close }, traces) {
  const meta = (file) =>
    JSON.parse(
      readFileSync(
        join(dir, 'packages/functions/.pikku', file + '.gen.json'),
        'utf8'
      )
    )
  const check = (kind, items, expected) =>
    assert.deepEqual(
      Object.keys(items).sort(),
      expected.sort(),
      kind + ' coverage changed'
    )
  check('agents', meta('agent/pikku-agent-wirings-meta').agentsMeta, [
    'projectHelper',
    'customerDesk',
    'triageAgent',
  ])
  check('scorers', meta('agent/pikku-scorer-wirings-meta').scorersMeta, [
    'answersFromTools',
    'staysOnProjects',
    'shortReplies',
  ])
  check('schedules', meta('scheduler/pikku-schedulers-wirings-meta'), [
    'heartbeat',
    'chaseOverdueTasks',
    'tidyDraftInvoices',
    'weeklyDigest',
  ])
  check('channels', meta('channel/pikku-channels-meta'), [
    'directory',
    'project-board',
    'team-room',
    'status-page',
  ])
  check('messaging', meta('messaging/pikku-messaging-wirings-meta'), ['team-relay'])
  check('triggers', meta('trigger/pikku-trigger-wirings-meta'), [
    'task-overdue',
    'bank:payment.received',
    'bank:task.overdue',
  ])
  check('subscriptions', meta('trigger/pikku-trigger-sources-meta'), [
    'task-overdue',
  ])
  check('incoming hooks', meta('webhooks/pikku-webhook-sources-meta'), [
    'bank',
    'resend',
  ])
  check('outgoing hooks', meta('webhooks/pikku-outgoing-webhooks-meta'), [
    'task.done',
    'project.closed',
    'invoice.paid',
  ])
  const mcp = meta('mcp/pikku-mcp-wirings-meta')
  check('MCP tools', mcp.toolsMeta, ['echoProbeMarker'])
  check('MCP resources', mcp.resourcesMeta, ['probe://agency/status'])
  check('MCP prompts', mcp.promptsMeta, ['echoMarker'])
  const cli = meta('cli/pikku-cli-wirings-meta').programs
  check('CLI programs', cli, ['probe', 'directory'])
  check('directory commands', cli.directory.commands, ['team'])
  check('team subcommands', cli.directory.commands.team.subcommands, ['roles'])
  check('CLI commands', cli.probe.commands, ['echo'])
  const exposed = Object.entries(meta('function/pikku-functions-meta'))
    .filter(([, v]) => v.expose)
    .map(([name]) => name)
  const workers = Object.values(
    meta('queue/pikku-queue-workers-wirings-meta')
  ).map((w) => w.pikkuFuncId)
  const endpoints = Object.values(mcp.resourcesMeta).concat(
    Object.values(mcp.promptsMeta),
    Object.values(mcp.toolsMeta)
  )
  const missing = new Set([
    ...exposed,
    ...workers,
    ...endpoints.map((endpoint) => endpoint.pikkuFuncId),
  ])
  const pending = new Map()
  let cursor = 0
  await until('expected OTLP outcomes', () => {
    for (; cursor < events.length; cursor++) {
      const e = events[cursor]
      if (
        e.type === 'run.hop' &&
        e.phase === 'end' &&
        e.outcome === (e.functionId === 'probeFail' ? 'error' : 'ok')
      ) {
        if (missing.delete(e.functionId)) pending.set(e.spanId, e)
      }
    }
    return !missing.size
  }).catch((error) => {
    throw new Error(error.message + ': ' + [...missing].join(', '))
  })
  // Match each live event to the backend export, including the trace and outcome.
  // Decode each batch only once as new exports arrive.
  let batch = 0
  const routes = Object.entries(meta('http/pikku-http-wirings-meta')).flatMap(
    ([method, wires]) => Object.keys(wires).map((path) => method + ':' + path)
  )
  const uncovered = new Set(routes)
  await until('matching OTLP spans', () => {
    for (; batch < traces.length; batch++) {
      for (const span of decodeTraces(traces[batch]).items) {
        const route = span.attributes['pikku.wire.id']?.string
        uncovered.delete(route)
        const event = pending.get(span.spanId)
        if (!event) continue
        assert.equal(span.traceId, event.traceId)
        assert.equal(
          span.attributes['pikku.function.id']?.string,
          event.functionId
        )
        assert.equal(span.status.code === 2, event.outcome === 'error')
        pending.delete(span.spanId)
      }
    }
    return !pending.size && !uncovered.size
  }).catch((error) => {
    throw new Error(
      error.message +
        ': ' +
        [
          ...uncovered,
          ...Array.from(pending.values(), (e) => e.functionId),
        ].join(', ')
    )
  })
  // A scheduler, trigger source or CLI command can finish before the SSE
  // connection opens. Its initial snapshot is part of the same event feed.
  // Freeze the captured prefix before waiting for the last OTLP batch.
  // Otherwise the replay can include spans that were never checked here.
  await close()
  const completed = [
    ...[...baseline.recent, ...baseline.open].flatMap((run) =>
      run.hops.map((hop) => ({ ...hop, traceId: run.traceId }))
    ),
    ...events.filter((e) => e.type === 'run.hop' && e.phase === 'end'),
  ].filter((e) => e.outcome)
  const identity = (span) => span.traceId + ':' + span.spanId
  assert.equal(
    new Set(completed.map(identity)).size,
    completed.length,
    'Duplicate live span completion'
  )
  const exported = new Map()
  let offset = 0
  await until('export of every completed live hop', () => {
    for (; offset < traces.length; offset++) {
      for (const span of decodeTraces(traces[offset]).items)
        exported.set(identity(span), span)
    }
    return completed.every((h) => exported.has(identity(h)))
  }).catch((error) => {
    throw new Error(
      error.message +
        ': ' +
        completed
          .filter((h) => !exported.has(identity(h)))
          .map((h) => h.name)
          .join(', ')
    )
  })
  const roots = new Map(
    [
      ...baseline.recent,
      ...baseline.open,
      ...events.filter((e) => e.type === 'run.started'),
    ].map((run) => [run.traceId, run.rootSpanId])
  )
  // Live parents refer to visible hops. Skip database and producer spans,
  // and anchor external transport parents at the first local span.
  function visibleParent(span) {
    const root = roots.get(span.traceId)
    assert(root, 'Missing trace root for ' + span.name)
    if (span.spanId === root) return null
    const seen = new Set([span.spanId])
    let id = span.parentSpanId
    while (id) {
      assert(!seen.has(id), 'Span parent cycle at ' + span.name)
      seen.add(id)
      const parent = exported.get(
        identity({ traceId: span.traceId, spanId: id })
      )
      if (!parent) break
      if (parent.kind !== 4 && !parent.attributes['db.system']) return id
      if (id === root) return null
      id = parent.parentSpanId
    }
    const first = exported.get(
      identity({ traceId: span.traceId, spanId: root })
    )
    return first && (first.kind === 4 || first.attributes['db.system'])
      ? null
      : root
  }
  for (const hop of completed) {
    const span = exported.get(identity(hop))
    assert.equal(
      visibleParent(span),
      hop.parentSpanId ?? null,
      hop.name + ' parent'
    )
    const duration = Number(span.endTimeUnixNano - span.startTimeUnixNano)
    assert.equal(
      Math.round(duration / 1000) / 1000,
      hop.durationMs,
      hop.name + ' duration'
    )
    const localId = span.attributes['pikku.function.id']?.string
    const namespace = span.attributes['pikku.addon.namespace']?.string
    if (localId) {
      const expected =
        namespace && !localId.startsWith(namespace + ':')
          ? namespace + ':' + localId
          : localId
      assert.equal(hop.functionId, expected, hop.name)
    }
    assert.equal(
      span.attributes['pikku.user.virtual']?.bool,
      hop.attributes['pikku.user.virtual'],
      hop.name + ' virtual user'
    )
    for (const key of [
      'pikku.function.id',
      'pikku.addon.namespace',
      'pikku.wire.type',
      'pikku.wire.id',
      'pikku.workflow.name',
      'pikku.workflow.run_id',
      'pikku.workflow.step',
      'pikku.agent.name',
      'pikku.cache.operation',
      'pikku.cache.prefix',
      'pikku.queue.name',
      'pikku.trigger.name',
    ]) {
      assert.equal(
        span.attributes[key]?.string,
        hop.attributes[key],
        hop.name + ' ' + key
      )
    }
    if (hop.attributes['pikku.cache.operation']) {
      assert.equal(
        span.attributes['pikku.cache.hit']?.bool,
        hop.attributes['pikku.cache.hit']
      )
      const ttl = span.attributes['pikku.cache.ttl']?.int
      assert.equal(
        ttl === undefined ? undefined : Number(ttl),
        hop.attributes['pikku.cache.ttl']
      )
    }
    if (hop.outcome === 'ok' || hop.outcome === 'error')
      assert.equal(span.status.code === 2, hop.outcome === 'error', hop.name)
  }
  // Check the reverse direction too. The SSE feed closes before the last
  // export is flushed, so only consider spans through the last matched end.
  const spans = [...exported.values()]
  const delivered = new Set(completed.map(identity))
  const through = completed.reduce((max, h) => {
    const end = exported.get(identity(h)).endTimeUnixNano
    return end > max ? end : max
  }, 0n)
  const lost = spans.filter(
    (s) =>
      s.kind !== 4 &&
      !s.attributes['db.system'] &&
      s.endTimeUnixNano <= through &&
      !delivered.has(identity(s))
  )
  assert.deepEqual(
    lost.map((s) => s.name),
    [],
    'Exported application spans missing from live stream'
  )
  for (const transport of ['cli', 'http', 'channel', 'rpc']) {
    assert(
      completed.some(
        (e) =>
          e.functionId === 'directory:directoryRoles' &&
          e.attributes['pikku.wire.type'] === transport &&
          e.outcome === 'ok'
      ),
      'Missing namespaced directory call over ' + transport
    )
  }
  const ids = new Set(
    spans.map((s) => s.attributes['pikku.function.id']?.string)
  )
  const names = new Set(spans.map((s) => s.attributes['pikku.wire.id']?.string))
  const registered = Object.keys(meta('function/pikku-functions-meta')).filter(
    (id) =>
      // The RPC dispatcher reports the target id on the HTTP envelope.
      // The virtual user schedule tick is generated but has no wiring in Probe.
      id !== 'rpcCaller' && id !== 'tickVirtualUserSchedules'
  )
  assert.deepEqual(
    registered.filter((id) => !ids.has(id)),
    [],
    'unobserved functions'
  )
  const requireHop = (key, value) =>
    assert(
      completed.some((e) => e.attributes[key] === value),
      'Missing live ' + key + ' ' + value
    )
  for (const key of Object.keys(
    meta('agent/pikku-agent-wirings-meta').agentsMeta
  ))
    requireHop('pikku.agent.name', key)
  const workflows = readdirSync(
    join(dir, 'packages/functions/.pikku/workflow/meta')
  )
    .filter(
      (file) =>
        file.endsWith('.gen.json') && !file.endsWith('-verbose.gen.json')
    )
    .map((file) => file.slice(0, -9))
  for (const workflow of workflows) {
    requireHop('pikku.workflow.name', workflow)
    assert(
      completed.some(
        (e) =>
          e.attributes['pikku.workflow.name'] === workflow &&
          e.attributes['pikku.workflow.step']
      ),
      'No step for ' + workflow
    )
  }
  for (const name of Object.keys(
    meta('queue/pikku-queue-workers-wirings-meta')
  ))
    requireHop('pikku.queue.name', name)
  for (const name of Object.keys(
    meta('scheduler/pikku-schedulers-wirings-meta')
  ))
    requireHop('pikku.wire.id', name)
  for (const name of Object.keys(meta('trigger/pikku-trigger-wirings-meta')))
    assert(
      completed.some(
        (h) =>
          h.attributes['pikku.trigger.name'] === name ||
          (h.kind === 'consumer' &&
            h.attributes['pikku.wire.type'] === 'trigger' &&
            h.attributes['pikku.wire.id'] === name)
      ),
      'No trigger delivery for ' + name
    )
  for (const [name, channel] of Object.entries(
    meta('channel/pikku-channels-meta')
  )) {
    for (const [field, routes] of Object.entries(channel.messageWirings ?? {}))
      for (const route of Object.keys(routes))
        requireHop('pikku.wire.id', [name, field, route].join(':'))
  }
  check('virtual users', meta('scopes/pikku-virtual-users-meta'), [
    'partner',
    'designer',
    'bookkeeper',
    'visitor',
  ])
  requireHop('pikku.user.virtual', true)
  assert(names.has('post:/rpc/:rpcName'))
  console.log(
    'PASS',
    completed.length,
    'matched live hops,',
    registered.length,
    'registered functions,',
    workflows.length,
    'workflows'
  )
  console.log(
    'PASS',
    routes.length,
    'HTTP routes and',
    endpoints.length,
    'MCP endpoints'
  )
  console.log(
    'PASS',
    exposed.length,
    'exposed functions and',
    workers.length,
    'queue workers'
  )
}
