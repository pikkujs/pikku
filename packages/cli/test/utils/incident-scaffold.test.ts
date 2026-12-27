import { test } from 'node:test'
import assert from 'node:assert/strict'
import { serializeIncidentScaffold } from '../../src/functions/wirings/incidents/scaffold.js'

test('incident surfaces default to private and confirmed tools are never direct RPC operations', () => {
  const generate = (
    settings?: Parameters<typeof serializeIncidentScaffold>[1]
  ) => serializeIncidentScaffold((name) => './' + name, settings)
  assert.doesNotMatch(
    generate(),
    /expose:true|mcp:true|incidentTools|executeConfirmed/
  )
  const read = generate({ mcp: true })
  assert.equal(read.match(/mcp:true/g)?.length, 4)
  assert.doesNotMatch(read, /expose:true|incidentTools|executeConfirmed/)
  const rpc = generate({ expose: true })
  assert.equal(rpc.match(/expose:true/g)?.length, 12)
  assert.doesNotMatch(rpc, /mcp:true|incidentTools|executeConfirmed/)
  const confirmed = generate({ mcpCommands: true, expose: true })
  assert.equal(
    confirmed.match(/expose:false,readonly:false,mcp:true/g)?.length,
    6
  )
  assert.equal(confirmed.match(/executeConfirmed\('/g)?.length, 6)
  assert.doesNotMatch(confirmed, /confirmedIgnoreIssue|confirmedResolveIssue/)
})
