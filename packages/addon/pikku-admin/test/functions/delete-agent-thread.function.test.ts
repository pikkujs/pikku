import assert from 'node:assert/strict'
import { test } from 'node:test'

import { deleteAgentThread } from '../../src/functions/delete-agent-thread.function.js'
import { isThreadOwner } from '../../src/functions/is-thread-owner.permission.js'

test('deleting a thread is gated on thread ownership', () => {
  assert.deepEqual(deleteAgentThread.permissions, { owner: isThreadOwner })
})
