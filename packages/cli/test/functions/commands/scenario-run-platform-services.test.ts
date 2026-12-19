import assert from 'node:assert/strict'
import { test } from 'node:test'

import { scenarioRun } from '../../../src/functions/commands/scenario.js'

test('--platform-services without --spawn is refused before anything runs', async () => {
  await assert.rejects(
    scenarioRun.func(
      {} as never,
      {
        environment: 'local',
        platformServices: ['./src/platform.ts'],
      } as never,
      {} as never
    ),
    /applies to the `pikku dev` that --spawn starts/
  )
})
