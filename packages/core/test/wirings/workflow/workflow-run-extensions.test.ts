import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { InMemoryWorkflowService } from '../../../src/wirings/workflow/in-memory-workflow-service.js'
import type { WorkflowRunExtension } from '../../../src/wirings/workflow/workflow-run-engine.types.js'

const nothing = async () => {}

const extension = (
  name: string,
  log: string[],
  declaration?: { methods: string[]; readable?: string[] }
): WorkflowRunExtension => ({
  attachRunContext: async () => {
    log.push(`${name}:attach`)
  },
  detachRunContext: () => {
    log.push(`${name}:detach`)
  },
  decorateRunWire: () => {
    log.push(`${name}:run-wire`)
  },
  decorateWorkflowWire: (wire: any) => {
    if (!declaration) return
    for (const method of declaration.methods) wire[method] = () => name
    return declaration
  },
  onBeforeRunFunc: nothing,
  onAfterRunFunc: nothing,
})

const wireOf = (service: InMemoryWorkflowService) =>
  service.createWorkflowWire('flow', 'run-1', {} as never)

describe('a workflow service with several run extensions', () => {
  test('keeps every extension, and runs a hook on each in the order added', async () => {
    const service = new InMemoryWorkflowService()
    const log: string[] = []
    service.addRunExtension(() => extension('a', log))
    service.addRunExtension(() => extension('b', log))
    await service.getRunExtension()!.attachRunContext('run-1', {})
    service.getRunExtension()!.decorateRunWire({} as never, {} as never)
    assert.deepEqual(log, ['a:attach', 'b:attach', 'a:run-wire', 'b:run-wire'])
  })

  test('unites the methods and readable names each declares', () => {
    const service = new InMemoryWorkflowService()
    service.addRunExtension(() =>
      extension('a', [], { methods: ['given'], readable: ['virtualUsers'] })
    )
    service.addRunExtension(() =>
      extension('b', [], { methods: ['runHarness'] })
    )
    const wire: any = wireOf(service)
    assert.equal(wire.given(), 'a')
    assert.equal(wire.runHarness(), 'b')
  })

  test('refuses a method two extensions both declare', () => {
    const service = new InMemoryWorkflowService()
    service.addRunExtension(() => extension('a', [], { methods: ['x'] }))
    service.addRunExtension(() => extension('b', [], { methods: ['x'] }))
    assert.throws(
      () => wireOf(service),
      /Two run extensions both declare the wire method 'x'/
    )
  })

  test('setRunExtension adds rather than replaces', () => {
    const service = new InMemoryWorkflowService()
    service.addRunExtension(() => extension('a', [], { methods: ['one'] }))
    service.setRunExtension(() => extension('b', [], { methods: ['two'] }))
    const wire: any = wireOf(service)
    assert.equal(wire.one(), 'a')
    assert.equal(wire.two(), 'b')
  })
})
