import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pikkuState } from '@pikku/core/state'
import { InMemoryWorkflowService } from '@pikku/core/services/in-memory-workflow'
import { loadUserBootstrap } from '../../../src/functions/commands/load-user-project.js'

const cliWorkflow = (name: string) =>
  ({
    name,
    pikkuFuncId: `workflow_${name}`,
    source: 'dsl',
    nodes: { a: { nodeId: 'a' } },
  }) as never

test('the CLI own workflows stay out of the app a dev process hosts', async () => {
  // What the CLI's generated pikku-workflow-wirings.gen.js does at startup.
  const meta = pikkuState(null, 'workflows', 'meta')
  meta['allWorkflow'] = cliWorkflow('allWorkflow')
  meta['ciWorkflow'] = cliWorkflow('ciWorkflow')
  pikkuState(null, 'workflows', 'registrations').set('allWorkflow', {
    name: 'allWorkflow',
    func: {},
  } as never)

  // An app with no workflow of its own writes nothing to workflow meta.
  const dir = mkdtempSync(join(tmpdir(), 'pikku-dev-app-'))
  const appFile = join(dir, 'pikku-bootstrap.gen.js')
  const marker = `__appBootstrapped_${Date.now()}`
  writeFileSync(appFile, `globalThis.${marker} = true\n`)

  const warnings: string[] = []
  try {
    await loadUserBootstrap(dir)
    assert.equal((globalThis as any)[marker], true, 'the app bootstrap ran')

    assert.deepEqual(pikkuState(null, 'workflows', 'meta'), {})
    assert.equal(pikkuState(null, 'workflows', 'registrations').size, 0)

    pikkuState(null, 'package', 'singletonServices', {
      logger: { warn: (m: string) => warnings.push(m) },
    } as never)
    new InMemoryWorkflowService().wireQueueWorkers()
    assert.deepEqual(warnings, [], 'no missing-orchestrator-queue warning')
  } finally {
    rmSync(dir, { recursive: true, force: true })
    delete (globalThis as any)[marker]
  }
})

test('a workflow the app registers after its bootstrap survives a second load', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pikku-dev-app-'))
  writeFileSync(join(dir, 'pikku-bootstrap.gen.js'), 'export {}\n')
  try {
    pikkuState(null, 'workflows', 'meta')['appFlow'] = cliWorkflow('appFlow')
    await loadUserBootstrap(dir)
    assert.ok(pikkuState(null, 'workflows', 'meta')['appFlow'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
