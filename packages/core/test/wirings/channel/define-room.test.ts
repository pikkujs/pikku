import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pikkuState, resetPikkuState } from '../../../src/pikku-state.js'
import { wireChannel } from '../../../src/wirings/channel/channel-runner.js'
import { getChannelRoom } from '../../../src/wirings/channel/local/room-handler.js'
import { defineRoom } from '../../../src/wirings/channel/define-room.js'
import type { ChannelsMeta } from '../../../src/wirings/channel/channel.types.js'

test('two routes can reload a shared definition without allowing mixed policies', () => {
  resetPikkuState()
  pikkuState(null, 'channel', 'meta', {
    a: { name: 'a', route: '/a' },
    b: { name: 'b', route: '/b' },
  } as ChannelsMeta)
  const first = defineRoom({
    id: 'sheet',
    name: 'Sheet',
    description: 'Live updates',
  })
  const next = defineRoom({ ...first, scopes: ['view'] })
  wireChannel({ name: 'a', route: '/a', rooms: [first] })
  wireChannel({ name: 'b', route: '/b', rooms: [first] })
  wireChannel({ name: 'a', route: '/a', rooms: [next] })
  assert.equal(getChannelRoom('a', 'sheet'), undefined)
  assert.equal(getChannelRoom('b', 'sheet'), undefined)
  wireChannel({ name: 'b', route: '/b', rooms: [next] })
  assert.equal(getChannelRoom('a', 'sheet'), next)
  assert.equal(getChannelRoom('b', 'sheet'), next)
  assert.equal(getChannelRoom('other', 'sheet'), undefined)
  assert.throws(
    () => wireChannel({ name: 'a', route: '/a', rooms: [first, next] }),
    /Duplicate room/
  )
  resetPikkuState()
})
