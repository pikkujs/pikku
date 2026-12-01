import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { reachableAgents } from '../../../src/wirings/virtual-user/virtual-user-agents.js'

const AGENTS = {
  'router-agent': {
    description: 'Routes requests to the right domain agent',
    expose: true,
  },
  'social-poster': {
    description: 'Drafts and schedules posts',
    scopes: ['content:write'],
    expose: true,
  },
  'refund-agent': {
    scopes: ['billing:write'],
    expose: true,
  },
}

describe('reachableAgents', () => {
  test('offers every agent when the virtual user holds no scopes to filter by', () => {
    assert.deepEqual(
      reachableAgents(AGENTS).map((a) => a.name),
      ['router-agent', 'social-poster', 'refund-agent']
    )
  })

  test('an agent gating itself with scopes is offered only to a virtual user holding them', () => {
    assert.deepEqual(
      reachableAgents(AGENTS, ['content:write']).map((a) => a.name),
      ['router-agent', 'social-poster']
    )
  })

  // Undeclared is not denied. A function gating itself with no scopes is open
  // to everybody, and an agent has to read the same way — inventing a denial
  // here would hide precisely the surfaces that really are open.
  test('an agent declaring no scopes stays open to everybody', () => {
    assert.deepEqual(
      reachableAgents(AGENTS, []).map((a) => a.name),
      ['router-agent']
    )
  })

  test('carries the description through, which is what the model chooses on', () => {
    const [router] = reachableAgents(AGENTS, ['content:write'])
    assert.equal(
      router!.description,
      'Routes requests to the right domain agent'
    )
  })

  test('omits description rather than passing undefined', () => {
    const refund = reachableAgents(AGENTS, ['billing:write']).find(
      (a) => a.name === 'refund-agent'
    )
    assert.deepEqual(refund, { name: 'refund-agent' })
  })

  test('offers the registration key, not the display name the agent declares', () => {
    assert.deepEqual(
      reachableAgents({
        adminAgent: { description: 'Runs the place', expose: true },
      }),
      [{ name: 'adminAgent', description: 'Runs the place' }]
    )
  })

  test('an exposed agent carrying nothing else is still offered under its key', () => {
    assert.deepEqual(reachableAgents({ orphan: { expose: true } }), [
      { name: 'orphan' },
    ])
  })

  // A virtual user calls an agent from outside the app, and an agent that is
  // not exposed answers that caller 404: offering it ends the run on the first
  // turn that takes the offer.
  test('an agent that is not exposed is not offered, whatever the scopes', () => {
    assert.deepEqual(
      reachableAgents(
        {
          dispatchAssistant: { description: 'Helps a dispatcher' },
          hidden: { expose: false },
        },
        ['jobs']
      ),
      []
    )
  })

  test('a project with no agents offers none', () => {
    assert.deepEqual(reachableAgents({}, ['admin']), [])
  })
})
