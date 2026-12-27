import { test } from 'node:test'
import type { WorkflowWireSleep } from '../../../src/wirings/workflow/dsl/workflow-dsl.types.js'

const sleep: WorkflowWireSleep = async () => {}

const typed = async (): Promise<void> => {
  await sleep('Wait two days', '2d')
  // @ts-expect-error a duration is a string such as '30s', not milliseconds
  await sleep('Wait a second', 1000)
}

test('typed', () => {
  void typed
})
