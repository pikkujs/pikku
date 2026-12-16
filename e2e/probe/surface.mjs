import assert from 'node:assert/strict'
import { appendFileSync } from 'node:fs'
import { statuses } from './errors.mjs'
import { browser } from './browser.mjs'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { decodeTraces, decodeLogs, decodeMetrics } from '@pikku/test'
import { verifySurface } from './registry.mjs'
import { until } from './client.mjs'
import { transports, automation, agents, visits } from './wires.mjs'

async function telemetry({ request, rpc, events, snapshot, hop }, sink) {
  for (const name of ['stream', 'snapshot'])
    await request('/otlp/runs/' + name, undefined, {
      as: {},
      status: 401,
      raw: true,
    })
  const marker = crypto.randomUUID()
  assert.equal((await rpc('probeEcho', { marker })).marker, marker)
  const error = await rpc('probeFail', { marker }, { status: 500 })
  assert.match(error.message, /probe-fail/)
  const echo = await hop('probeEcho')
  const failed = await hop('probeFail', 'error')
  assert.equal(failed.traceId, error.errorId)
  for (const [end, terminal] of [
    [echo, 'run.finished'],
    [failed, 'run.failed'],
  ]) {
    const trace = events.filter((e) => e.traceId === end.traceId)
    assert(trace.some((e) => e.type === 'run.started' && e.seq < end.seq))
    assert(
      trace.some(
        (e) =>
          e.type === 'run.hop' && e.phase === 'start' && e.spanId === end.spanId
      )
    )
    assert(trace.some((e) => e.type === terminal && e.seq > end.seq))
  }
  const state = await snapshot()
  assert(
    state.recent.some(
      (r) => r.traceId === error.errorId && r.outcome === 'error'
    )
  )
  assert(
    state.health.entries.some((e) => e.key === 'probeFail' && e.errors > 0)
  )
  for (const end of [echo, failed]) {
    const span = await until('export for ' + end.functionId, () =>
      sink.exports.traces
        .flatMap((b) => decodeTraces(b).items)
        .find((s) => s.traceId === end.traceId && s.spanId === end.spanId)
    )
    assert.equal(span.status.code === 2, end === failed)
    assert(span.endTimeUnixNano >= span.startTimeUnixNano)
  }
  const log = await until('OTLP echo log', () =>
    sink.exports.logs
      .flatMap((b) => decodeLogs(b).items)
      .find((l) => l.body.string === 'probe-echo ' + marker)
  )
  assert.equal(log.traceId, echo.traceId)
  assert.equal(log.spanId, echo.spanId)
  const memory = await until('OTLP process metrics', () =>
    sink.exports.metrics
      .flatMap((b) => decodeMetrics(b).items)
      .find((m) => m.name === 'process.memory.rss')
  )
  assert.equal(memory.unit, 'By')
  assert(memory.points.some((p) => p.value > 0))
  console.log('Telemetry matched protected snapshot, SSE and exported OTLP')
}

async function authentication(
  { request, jwt, privileged, events, hop, url },
  sink
) {
  const sign = (userId) =>
    jwt.encode({ value: 5, unit: 'minute' }, { userId, scopes: [] })
  const cookie = 'probe_session=' + (await sign('probe-cookie'))
  const marker = crypto.randomUUID()
  const echo = (as, status = 200) =>
    request('/probe/echo', { marker }, { as, status, raw: true })
  await echo({ authorization: 'Bearer invalid' }, 401)
  await echo({ 'x-api-key': await sign('probe-disabled') }, 403)
  await echo({ cookie, origin: 'https://example.invalid' }, 403)
  for (const [userId, as] of [
    ['probe-operator', privileged],
    ['probe-cookie', { cookie, origin: url }],
    ['probe-key', { 'x-api-key': await sign('probe-key') }],
  ]) {
    const start = events.length
    assert.equal((await (await echo(as)).json()).marker, marker)
    const end = await hop('probeEcho', 'ok', start)
    const span = await until('authenticated export ' + userId, () =>
      sink.exports.traces
        .flatMap((batch) => decodeTraces(batch).items)
        .find((s) => s.traceId === end.traceId && s.spanId === end.spanId)
    )
    assert.equal(span.attributes['pikku.user.id']?.string, userId)
  }
}

async function catalogue({ rpc, privileged, hop, events }) {
  const page = (data, status = 200) =>
    rpc('probeProjectRows', data, { as: privileged, status })
  const first = await page({ limit: 1 })
  assert.equal(first.rows.length, 1)
  assert.equal(first.nextCursor, first.rows[0].projectId)
  const rest = await page({ cursor: first.nextCursor, limit: 25 })
  assert(
    rest.rows.length &&
      rest.rows.every((row) => row.projectId > first.nextCursor)
  )
  assert.equal(rest.nextCursor, null)
  const matches = await page({ search: first.rows[0].name })
  assert.equal(matches.rows[0].projectId, first.nextCursor)
  await page({ limit: 26 }, 403)
  const start = events.length
  const invalid = await page({ cursor: 'invalid' }, 400)
  assert.equal(invalid.message, 'Invalid project cursor')
  const failure = await hop('probeProjectRows', 'error', start)
  assert.equal(failure.traceId, invalid.errorId)
}

async function agency({ request, rpc, hop }) {
  assert.equal(await request('/api/auth/get-session'), null)
  for (const name of ['billing', 'projects'])
    await request('/machine/' + name, undefined, { status: 403 })
  await rpc('readBilling', {}, { status: 403 })
  await rpc('listVirtualUserRuns', {}, { status: 403 })
  const flags = await request('/feature-flags')
  assert.equal(typeof flags.newInvoiceLayout, 'boolean')
  const config = await rpc('probeConfig', {
    variable: 'SUPPORT_EMAIL',
    secret: 'PROBE_DISABLED',
  })
  assert.equal(config.secretSha256, null)
  const { projects } = await rpc('listProjects', { status: 'active' })
  assert(projects.length > 0)
  assert.equal(
    (await rpc('probeProjectCount', { status: 'active' })).projects,
    projects.length
  )
  assert.equal(
    (await rpc('getProject', { projectId: 'prj_menu' })).projectId,
    'prj_menu'
  )
  assert(
    (await rpc('listCustomers')).customers.some(
      (c) => c.customerId === 'cus_ada'
    )
  )
  // A second read must use the previously populated cache.
  assert.equal(
    (await rpc('probeProjectCount', { status: 'active' })).projects,
    projects.length
  )
  const task = await rpc('createTask', {
    projectId: 'prj_menu',
    title: 'Probe testing',
  })
  assert.equal((await rpc('completeTask', { taskId: task.taskId })).done, true)
  assert.equal(
    (
      await rpc('renameCustomer', {
        customerId: 'cus_ada',
        name: 'Probe customer',
      })
    ).name,
    'Probe customer'
  )
  assert.equal(
    (await rpc('chargeInvoice', { invoiceId: 'inv_1002' })).status,
    'paid'
  )
  assert((await rpc('slowReport', { ms: 80 })).invoices > 0)
  assert((await hop('slowReport')).durationMs >= 70)
  const state = await request('/otlp/runs/snapshot')
  // RPC dispatch and its handler can both carry the target function ID.
  // Compare whole requests in issue order, counting the SQL owned by their hops.
  const reads = state.recent
    .filter((r) => r.hops.some((h) => h.functionId === 'probeProjectCount'))
    .sort((a, b) => a.startedSeq - b.startedSeq)
  const counts = reads.map((r) =>
    r.hops.reduce((sum, h) => sum + (h.db?.count ?? 0), 0)
  )
  assert.deepEqual(
    reads.map((run) =>
      run.hops
        .filter((hop) => hop.attributes['pikku.cache.operation'])
        .map((hop) => {
          const parent = run.hops.find((h) => h.spanId === hop.parentSpanId)
          assert.equal(parent?.functionId, 'probeProjectCount')
          assert.equal(hop.kind, 'client')
          assert.equal(hop.outcome, 'ok')
          assert.equal(
            hop.attributes['pikku.cache.prefix'],
            'agency.project-count'
          )
          assert.equal(
            hop.name,
            'cache.' + hop.attributes['pikku.cache.operation']
          )
          return [
            hop.name,
            hop.attributes['pikku.cache.hit'],
            hop.attributes['pikku.cache.ttl'],
          ]
        })
    ),
    [
      [
        ['cache.get', false, undefined],
        ['cache.set', undefined, 300],
      ],
      [['cache.get', true, undefined]],
    ],
    'Expected one miss and write followed by one hit'
  )
  assert.equal(counts.length, 2)
  assert(
    counts[0] > counts[1],
    'The cached read must issue fewer SQL queries: ' + counts.join(', ')
  )
}

async function analyticsEvents({ rpc, hop, events, url }, sink, db, dir) {
  const helpers = await import(
    pathToFileURL(join(dir, 'packages/functions/.pikku/scenarios/index.ts'))
      .href
  )
  const call = (name, ...args) => {
    const value = helpers[name](...args)
    appendFileSync(
      join(dir, 'used-symbols.txt'),
      '#pikku/scenarios:' + name + '\n'
    )
    return value
  }
  const marker = crypto.randomUUID()
  assert.equal((await rpc('probeTrack', { marker })).tracked, true)
  const source = 'http://127.0.0.1:7104'
  const analytics = db.query(
    'SELECT source, function_id, trace_id, anonymous_id, vendor_ids, consent ' +
      'FROM pikku_analytics_events WHERE trace_id = ? AND source = ?'
  )
  const tracked = await hop('probeTrack')
  const persisted = await until('server event linked to trace', () =>
    analytics.get(tracked.traceId, 'server')
  )
  assert.equal(persisted.function_id, tracked.functionId)
  await until('analytics mirror linked to trace', () =>
    sink.exports.logs.some((batch) =>
      decodeLogs(batch).items.some(
        (log) =>
          log.body.string === 'probe-analytics page_viewed ' + tracked.traceId
      )
    )
  )
  const jar = call('createCookieJar', source)
  const record = async (cookie, returning = false) => {
    const start = events.length
    const body = {
      events: [{ event: { name: 'page_viewed', path: '/probe/' + marker } }],
    }
    const send = (target, options) =>
      jar.fetch(target, {
        ...options,
        signal: AbortSignal.timeout(15000),
      })
    let result, cookies
    if (returning) {
      result = await call('postScenarioJson', url + '/analytics', {
        body,
        headers: { cookie },
        fetch: send,
      })
    } else {
      const response = await send(url + '/analytics', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify(body),
      })
      cookies = response.headers.getSetCookie()
      result = await call('readVirtualUserHttpResponse', response)
    }
    assert.equal(result.status, 200)
    assert.equal(result.body.accepted, 1)
    const ingest = await hop('analyticsIngest', 'ok', start)
    const row = await call(
      'pollUntil',
      () => analytics.get(ingest.traceId, 'client') ?? undefined
    )
    assert(row, 'browser event missing for ' + ingest.traceId)
    assert.equal(row.function_id, ingest.functionId)
    return { row, cookies }
  }
  const denied = await record('probe_consent=denied')
  assert.equal(JSON.parse(denied.row.consent).analytics, false)
  assert.equal(denied.row.anonymous_id, null)
  assert.equal(denied.row.vendor_ids, null)
  assert(!denied.cookies.some((c) => /^probe_(aid|vendor)=/.test(c)))
  const allowed = await record('probe_consent=granted')
  assert.equal(JSON.parse(allowed.row.consent).analytics, true)
  assert.match(allowed.row.anonymous_id, /^[0-9a-f-]{36}$/)
  assert.match(JSON.parse(allowed.row.vendor_ids).probe, /^\d{12}$/)
  assert.equal(
    allowed.cookies.filter((c) => /^probe_(aid|vendor)=/.test(c)).length,
    2
  )
  const returning = await record('probe_consent=granted', true)
  assert.equal(returning.row.anonymous_id, allowed.row.anonymous_id)
  assert.equal(returning.row.vendor_ids, allowed.row.vendor_ids)
  await until(
    'server and browser analytics',
    async () =>
      new Set(
        (await rpc('probeStoredEvents', { marker })).events.map((e) => e.source)
      ).size === 2
  )
}

async function content({ rpc, url }) {
  const name = 'probe/file.txt',
    text = 'signed file'
  const { readBack, listed, downloadUrl } = await rpc('probeStoreFile', {
    name,
    text,
  })
  assert.equal(readBack, text)
  assert(listed.includes(name))
  const download = new URL(downloadUrl, url)
  assert.equal(
    await (await fetch(url + download.pathname + download.search)).text(),
    text
  )
  assert((await rpc('probeDeleteFile', { name })).deleted)
  assert.equal((await rpc('probeReadFile', { name })).text, null)
  const signed = await rpc('probeUploadUrl', { name })
  const put = await fetch(new URL(signed.uploadUrl, url), {
    method: signed.uploadMethod,
    headers: signed.uploadHeaders,
    body: text,
  })
  assert(put.ok, 'signed upload ' + put.status)
  assert.equal((await rpc('probeReadFile', { name })).text, text)
}

async function collections({ rpc }) {
  const { collections } = await rpc('describeCollections')
  const fixtures = {
    Customer: [
      { name: 'Probe', email: 'probe@example.invalid' },
      { name: 'Changed' },
    ],
    Project: [{ name: 'Testing', customerId: 'cus_ada' }, { name: 'New name' }],
    Task: [{ title: 'Verify', projectId: 'prj_menu' }, { title: 'Verified' }],
    Article: [{ title: 'News', slug: 'probe-news' }, { title: 'Update' }],
    Invoice: [null, { amountCents: 1200 }],
  }
  assert.equal(collections.length, Object.keys(fixtures).length)
  for (const [kind, [values, patch]] of Object.entries(fixtures)) {
    const { primaryKey } = collections.find(
      (c) => c.name === kind.toLowerCase()
    )
    assert((await rpc('listCollection' + kind)).rows.length)
    const id = values
      ? (await rpc('createCollection' + kind, { values })).row[primaryKey]
      : 'inv_1006'
    assert.equal(
      (await rpc('getCollection' + kind, { id })).row[primaryKey],
      id
    )
    const { row } = await rpc('updateCollection' + kind, { id, patch })
    for (const [key, value] of Object.entries(patch))
      assert.equal(row[key], value)
    if (kind === 'Task' || kind === 'Article') {
      await rpc('deleteCollection' + kind, { id })
      await rpc('getCollection' + kind, { id }, { status: 404 })
    }
  }
  for (const [name, id] of [
    ['Project', 'prj_menu'],
    ['Customer', 'cus_ada'],
  ]) {
    assert(
      (await rpc('countCollection' + name + 'Links', { id })).linked.some(
        (link) => link.count > 0
      )
    )
  }
  for (const [field, id] of [
    ['ProjectCustomerId', 'cus_ada'],
    ['TaskProjectId', 'prj_menu'],
    ['InvoiceCustomerId', 'cus_ada'],
  ]) {
    assert(
      (
        await rpc('searchCollection' + field + 'Options', { ids: [id] })
      ).rows.some((row) => row.id === id)
    )
  }
}

async function registeredErrors({ request, hop, events, headers }) {
  for (const [name, status] of Object.entries(statuses)) {
    const start = events.length
    await request(
      '/probe/echo',
      { marker: 'failure' },
      {
        as: { ...headers, 'x-probe-error': name },
        status,
        raw: true,
      }
    )
    const failure = await hop(
      'http:post:/probe/echo',
      [401, 403].includes(status) ? 'denied' : 'error',
      start
    )
    assert.equal(failure.errorName, name)
    assert.equal(failure.attributes['http.response.status_code'], status, name)
  }
}

export async function exercise(api, sink, db, dir, scenarios) {
  const failures = []
  for (const test of [
    telemetry,
    authentication,
    catalogue,
    agency,
    analyticsEvents,
    content,
    collections,
    transports,
    automation,
    agents,
    visits,
    scenarios,
    registeredErrors,
    ...(process.env.PROBE_BROWSER === '1' ? [browser] : []),
  ]) {
    try {
      await test(api, sink, db, dir)
      console.log('PASS', test.name || 'scenarios')
    } catch (error) {
      console.error(
        'FAIL',
        test.name,
        error.message.slice(0, 350),
        error.stack.split('\n').find((x) => x.includes('probe/'))
      )
      failures.push(error)
    }
  }
  if (failures.length) throw new AggregateError(failures, 'Probe checks failed')
  const hooks = new Set([
    'probe-expected telemetry',
    'probe-delivery team-room',
    'probe-assistant projectHelper input',
    'probe-assistant projectHelper output',
  ])
  let batch = 0
  await until('middleware log export', () => {
    for (; batch < sink.exports.logs.length; batch++) {
      for (const log of decodeLogs(sink.exports.logs[batch]).items)
        hooks.delete(log.body.string)
    }
    return hooks.size === 0
  }).catch((error) => {
    throw new Error(error.message + ': ' + [...hooks].join(', '))
  })
  await verifySurface(dir, api, sink.exports.traces)
}
