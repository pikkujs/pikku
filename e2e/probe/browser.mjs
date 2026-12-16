import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { instrument } from './instrument.mjs'
import { readFileSync, writeFileSync, appendFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { until } from './client.mjs'

// The browser and React SDK come from Probe. Keep Playwright on Node and
// pass the ephemeral test header over stdin, never in the browser bundle.
export async function browser(api, _sink, db, dir) {
  const entry = join(dir, 'probe-react.jsx')
  const source = readFileSync(join(import.meta.dirname, 'react.jsx'), 'utf8')
  writeFileSync(
    entry,
    'globalThis.__usage=new Set();globalThis.__probeUsed=(k,v)=>(globalThis.__usage.add(k),v);\n' +
      instrument(entry, source)
  )
  const build = await Bun.build({
    entrypoints: [entry],
    target: 'browser',
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  })
  if (!build.success) throw new AggregateError(build.logs)
  const start = api.events.length
  const child = spawn('node', [join(import.meta.dirname, 'playwright.mjs')], {
    cwd: dir,
    stdio: ['pipe', 'pipe', 'inherit'],
    timeout: 50000,
  })
  let output = ''
  child.stdout.on('data', (data) => (output += data.toString()))
  const closed = once(child, 'close')
  child.stdin.end(
    JSON.stringify({
      script: await build.outputs[0].text(),
      url: api.url,
      headers: api.headers,
    })
  )
  const [code] = await closed
  assert.equal(code, 0, 'React Probe failed')
  const { trace, usage } = JSON.parse(output)
  appendFileSync(join(dir, 'used-symbols.txt'), usage.join('\n') + '\n')
  await until('browser echo in OTLP', () =>
    api.events
      .slice(start)
      .some(
        (e) =>
          e.type === 'run.hop' &&
          e.traceId === trace &&
          e.functionId === 'probeEcho' &&
          e.outcome === 'ok'
      )
  )
  for (const id of [
    'directory:directoryRoles',
    'listProjects',
    'probeTrack',
    'analyticsIngest',
  ])
    await api.hop(id, 'ok', start)
  const event = await api.hop('analyticsIngest', 'ok', start)
  assert(
    db
      .query(
        'SELECT 1 FROM pikku_analytics_events WHERE trace_id = ? AND source = ?'
      )
      .get(event.traceId, 'client')
  )
}
