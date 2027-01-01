import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fanoutChildren } from '../../../../src/functions/commands/import-n8n.js'
import {
  flowFunctionGrants,
  serializeFlowWirings,
} from '../../../../src/functions/wirings/flow/serialize-flow-wirings.js'

const wiring = (flow: Parameters<typeof flowFunctionGrants>[0]) =>
  serializeFlowWirings((name) => name, flowFunctionGrants(flow))
    .split('\n')
    .at(-2)

test('scaffold.flow: true wires the addon without grants', () => {
  assert.equal(
    wiring(true),
    "wireAddon({ name: 'flow', package: '@pikku/addon-flow' })"
  )
})

test('scaffold.flow lends the functions it names', () => {
  assert.equal(
    wiring({ functionGrants: ['chargeCustomer', 'mail:send'] }),
    `wireAddon({ name: 'flow', package: '@pikku/addon-flow', functionGrants: ["chargeCustomer","mail:send"] })`
  )
})

test('scaffold.flow refuses anything else', () => {
  for (const flow of [
    { grants: [] },
    { functionGrants: 'x' },
    { functionGrants: [1] },
  ])
    assert.throws(
      () => flowFunctionGrants(flow as never),
      /scaffold\.flow must be/
    )
})

test('an import names what flow:fanout runs, besides functions of flow itself', () => {
  const code = ['a:send', 'flow:httpRequest', 'a:send', 'mine']
    .map((name) => `      child: "${name}",`)
    .join('\n')
  assert.deepEqual(
    fanoutChildren({ 'x/x.flow.ts': code, 'x/x.start.ts': '  child: "no",' }),
    ['a:send', 'mine']
  )
})
