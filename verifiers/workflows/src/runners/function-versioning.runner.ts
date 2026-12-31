import { InMemoryWorkflowService } from '@pikku/core/services/in-memory-workflow'
import type { PikkuWorkflowService } from '@pikku/core/workflow'
import type { KyselyPikkuDB } from '@pikku/kysely'
import { pikkuState } from '@pikku/core/state'
import { rpcService } from '@pikku/core/rpc'
import type { QueueService } from '@pikku/core/queue'

import { createSingletonServices } from '../services.js'
import { createConfig, connectionString } from '../config.js'
import { workflowTestData } from './workflow-test-data.js'

import '../../.pikku/pikku-bootstrap.gen.js'

const noopQueueService: QueueService = {
  supportsResults: false,
  add: async () => 'noop',
  getJob: async () => null,
}

type Backend = 'memory' | 'pg' | 'redis'

function parseBackend(): Backend {
  if (process.argv.includes('--pg')) return 'pg'
  if (process.argv.includes('--redis')) return 'redis'
  return 'memory'
}

async function createWorkflowService(backend: Backend): Promise<{
  workflowService: PikkuWorkflowService
  cleanup: () => Promise<void>
}> {
  if (backend === 'pg') {
    const { PgKyselyWorkflowService, PgKyselyLeaseService } =
      await import('@pikku/kysely-postgres')
    const postgres = (await import('postgres')).default
    const { Kysely } = await import('kysely')
    const { PostgresJSDialect } = await import('kysely-postgres-js')
    const sql = postgres(connectionString)
    const db = new Kysely<KyselyPikkuDB>({
      dialect: new PostgresJSDialect({ postgres: sql }),
    })
    const leaseService = new PgKyselyLeaseService(db)
    await leaseService.init()
    const workflowService = new PgKyselyWorkflowService(db, { leaseService })
    await workflowService.init()
    return {
      workflowService,
      cleanup: async () => {
        await workflowService.close()
        await sql.end()
      },
    }
  }

  if (backend === 'redis') {
    const { RedisWorkflowService, RedisLeaseService } =
      await import('@pikku/redis')
    const leaseService = new RedisLeaseService(undefined)
    const workflowService = new RedisWorkflowService(undefined, {
      leaseService,
    })
    await workflowService.init()
    return {
      workflowService,
      cleanup: async () => {
        await workflowService.close()
        await leaseService.close()
      },
    }
  }

  const workflowService = new InMemoryWorkflowService()
  return {
    workflowService,
    cleanup: async () => {
      await workflowService.close()
    },
  }
}

async function main(): Promise<void> {
  const backend = parseBackend()
  console.log(`=== Function Versioning Integration Tests (${backend}) ===\n`)

  const config = await createConfig()
  const { workflowService, cleanup } = await createWorkflowService(backend)

  const singletonServices = await createSingletonServices(config, {
    queueService: noopQueueService,
    workflowService,
  })

  const rpc = rpcService.getContextRPCService(
    {
      ...singletonServices,
      deploymentService: {
        async init() {},
        async start() {},
        async stop() {},
        async invoke() {
          throw new Error('No deployment for the missing version')
        },
      },
    },
    {}
  )
  const functionMeta = pikkuState(null, 'function', 'meta')!
  const rpcMeta = pikkuState(null, 'rpc', 'meta')!
  const workflowsMeta = pikkuState(null, 'workflows', 'meta')!

  const results: Array<{
    name: string
    status: 'success' | 'failed'
    error?: string
    duration: number
  }> = []

  async function test(name: string, fn: () => Promise<void>): Promise<void> {
    const start = Date.now()
    try {
      await fn()
      const duration = Date.now() - start
      results.push({ name, status: 'success', duration })
      console.log(`PASS: ${name} (${duration}ms)`)
    } catch (error: any) {
      const duration = Date.now() - start
      results.push({ name, status: 'failed', error: error.message, duration })
      console.log(`FAIL: ${name} - ${error.message} (${duration}ms)`)
    }
  }

  // ── Phase 1: Meta validation ──────────────────────────────────
  console.log('── Phase 1: Meta validation ──')

  await test('function.meta has processItem@v1', async () => {
    const meta = functionMeta['processItem@v1']
    if (!meta) throw new Error('processItem@v1 not found in function.meta')
    if (meta.version !== 1) {
      throw new Error(`expected version 1, got ${meta.version}`)
    }
  })

  await test('function.meta has processItem@v2', async () => {
    const meta = functionMeta['processItem@v2']
    if (!meta) throw new Error('processItem@v2 not found in function.meta')
    if (meta.version !== 2) {
      throw new Error(`expected version 2, got ${meta.version}`)
    }
  })

  await test('function.meta does not have bare processItem', async () => {
    if (functionMeta['processItem']) {
      throw new Error(
        'bare processItem should have been renamed to processItem@v2'
      )
    }
  })

  await test('rpc.meta maps processItem to processItem@v2', async () => {
    const mapped = rpcMeta['processItem']
    if (mapped !== 'processItem@v2') {
      throw new Error(`expected processItem@v2, got ${mapped}`)
    }
  })

  await test('rpc.meta maps processItem@v1 to processItem@v1', async () => {
    const mapped = rpcMeta['processItem@v1']
    if (mapped !== 'processItem@v1') {
      throw new Error(`expected processItem@v1, got ${mapped}`)
    }
  })

  // ── Phase 2: Workflow graph validation ────────────────────────
  console.log('\n── Phase 2: Workflow graph validation ──')

  await test('versionedItemWorkflow has graphHash', async () => {
    const meta = workflowsMeta['versionedItemWorkflow'] as any
    if (!meta)
      throw new Error('versionedItemWorkflow not found in workflows.meta')
    if (!meta.graphHash) throw new Error('graphHash is missing')
  })

  await test('workflow graph nodes have @v suffixed rpcNames', async () => {
    const meta = workflowsMeta['versionedItemWorkflow'] as any
    const nodes = meta.nodes
    let foundVersioned = false
    for (const node of Object.values(nodes) as any[]) {
      if (node.rpcName) {
        if (!node.rpcName.includes('@v')) {
          throw new Error(
            `rpcName '${node.rpcName}' is missing @v version suffix`
          )
        }
        foundVersioned = true
      }
    }
    if (!foundVersioned) {
      throw new Error('no rpc nodes found in workflow graph')
    }
  })

  await test('workflow graph stamps processItem@v2 (latest)', async () => {
    const meta = workflowsMeta['versionedItemWorkflow'] as any
    const processNode = Object.values(meta.nodes).find((node: any) =>
      node.rpcName?.startsWith('processItem@')
    ) as { rpcName: string } | undefined
    if (!processNode) throw new Error('Process item node not found')
    if (processNode.rpcName !== 'processItem@v2') {
      throw new Error(`expected processItem@v2, got ${processNode.rpcName}`)
    }
  })

  // ── Phase 3: Inline execution (latest version) ───────────────
  console.log('\n── Phase 3: Inline execution (latest version) ──')

  await test('versionedItemWorkflow inline produces v2 output', async () => {
    const { runId } = await workflowService.startWorkflow(
      'versionedItemWorkflow',
      workflowTestData['versionedItemWorkflow'],
      { type: 'test' },
      rpc,
      { inline: true }
    )
    const run = await workflowService.getRun(runId)
    if (run?.status !== 'completed') {
      throw new Error(`expected completed, got ${run?.status}`)
    }
    const output = run.output as { result: string; version: number }
    if (output.result !== 'processed-v2') {
      throw new Error(`expected processed-v2, got ${output.result}`)
    }
    if (output.version !== 2) {
      throw new Error(`expected version 2, got ${output.version}`)
    }
  })

  // ── Phase 4: Direct v1 invocation ─────────────────────────────
  console.log('\n── Phase 4: Direct v1 invocation ──')

  await test('rpc.invoke processItem@v1 returns v1 output', async () => {
    const result = await (rpc as any).invoke('processItem@v1', {
      itemId: 'item-456',
    })
    if (result.result !== 'processed-v1') {
      throw new Error(`expected processed-v1, got ${result.result}`)
    }
    if (result.version !== 1) {
      throw new Error(`expected version 1, got ${result.version}`)
    }
  })

  await test('rpc.invoke processItem resolves to v2', async () => {
    const result = await (rpc as any).invoke('processItem', {
      itemId: 'item-789',
    })
    if (result.result !== 'processed-v2') {
      throw new Error(`expected processed-v2, got ${result.result}`)
    }
    if (result.version !== 2) {
      throw new Error(`expected version 2, got ${result.version}`)
    }
  })

  // ── Phase 5: Version mismatch with fallback ───────────────────
  console.log('\n── Phase 5: Version mismatch with fallback ──')

  await test('registerWorkflowVersions stores versioned workflow graph', async () => {
    await workflowService.registerWorkflowVersions()
    const meta = workflowsMeta['versionedItemWorkflow'] as any
    const v = await workflowService.getWorkflowVersion(
      'versionedItemWorkflow',
      meta.graphHash
    )
    if (!v) throw new Error('versionedItemWorkflow version not stored')
  })

  await test('a stored v1 graph waits for its pinned RPC and resumes after redeployment', async () => {
    const name = 'versionedItemWorkflow'
    const latest = workflowsMeta[name]!
    const original = structuredClone(latest)
    original.graphHash = 'pre-deploy-v1'
    for (const node of Object.values(original.nodes!) as any[]) {
      if (node.rpcName === 'processItem@v2') node.rpcName = 'processItem@v1'
    }
    const pinned = rpcMeta['processItem@v1']!
    try {
      workflowsMeta[name] = original
      const { runId } = await workflowService.startWorkflow(
        name,
        workflowTestData[name],
        { type: 'test' },
        rpc
      )
      workflowsMeta[name] = latest
      delete rpcMeta['processItem@v1']
      await workflowService.orchestrateWorkflow(runId, rpc)
      const paused = await workflowService.getRun(runId)
      if (
        paused?.status !== 'suspended' ||
        paused.error?.code !== 'RPC_NOT_FOUND'
      )
        throw new Error('expected missing v1 to suspend, got ' + paused?.status)
      rpcMeta['processItem@v1'] = pinned
      await workflowService.orchestrateWorkflow(runId, rpc)
      const resumed = await workflowService.getRun(runId)
      if (resumed?.status !== 'completed' || resumed.output?.version !== 1)
        throw new Error('stored v1 did not complete with v1 output')
    } finally {
      workflowsMeta[name] = latest
      rpcMeta['processItem@v1'] = pinned
    }
  })

  await test('new runs use the latest graph', async () => {
    const { runId } = await workflowService.startWorkflow(
      'versionedItemWorkflow',
      workflowTestData['versionedItemWorkflow'],
      { type: 'test' },
      rpc,
      { inline: true }
    )
    const run = await workflowService.getRun(runId)
    if (run?.status !== 'completed') {
      throw new Error(`expected completed, got ${run?.status}`)
    }
  })

  // ── Summary ────────────────────────────────────────────────────
  console.log('\n=== Summary ===')
  const passed = results.filter((r) => r.status === 'success').length
  const failed = results.filter((r) => r.status === 'failed').length

  console.log(`Passed:  ${passed}`)
  console.log(`Failed:  ${failed}`)
  console.log(`Total:   ${results.length}`)

  if (failed > 0) {
    console.log('\n=== Failed Tests ===')
    for (const result of results.filter((r) => r.status === 'failed')) {
      console.log(`  ${result.name}: ${result.error}`)
    }
  }

  await cleanup()
  process.exit(failed > 0 ? 1 : 0)
}

main().catch((error) => {
  console.error('Runner failed:', error)
  process.exit(1)
})
