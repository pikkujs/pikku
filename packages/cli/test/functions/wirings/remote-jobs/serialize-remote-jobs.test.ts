import { describe, test } from 'node:test'
import assert from 'node:assert'
import { serializeRemoteJobs } from '../../../../src/functions/wirings/remote-jobs/serialize-remote-jobs.js'
import { remoteJobsSchemasFile } from '../../../../src/utils/remote-jobs-schemas-file.js'

const leaf = (name: string) => `./${name}/index.js`

describe('serializeRemoteJobs', () => {
  test('wires both inbox routes on the paths a dispatcher already posts to', () => {
    const { functions } = serializeRemoteJobs(leaf)
    assert.ok(functions.includes("route: '/__pikku/queue-job'"))
    assert.ok(functions.includes("route: '/__pikku/scheduler-job'"))
    assert.ok(functions.includes("tags: ['pikku']"))
  })

  test('exempts both inbox routes from the global rate limit', () => {
    const { functions } = serializeRemoteJobs(leaf)
    for (const route of ['/__pikku/queue-job', '/__pikku/scheduler-job']) {
      const wiring = functions.slice(
        functions.indexOf(`route: '${route}'`),
        functions.indexOf('})', functions.indexOf(`route: '${route}'`))
      )
      assert.ok(
        wiring.includes('rateLimit: false'),
        `${route} receives deliveries from the platform, so counting them would refuse jobs`
      )
    }
  })

  test('the schemas keep what core reads, which zod would otherwise strip', () => {
    const { schemas } = serializeRemoteJobs(leaf)
    const [queue, scheduled] = schemas.split('RemoteScheduledJob')
    assert.ok(queue?.includes('traceparent: z.string().optional()'))
    assert.ok(queue?.includes('pikkuUserId: z.string().optional()'))
    assert.ok(scheduled?.includes('traceparent: z.string().optional()'))
    assert.ok(!schemas.includes('traceId'))
  })

  test('spells the routes out so the inspector can read them', () => {
    const { functions } = serializeRemoteJobs(leaf)
    assert.ok(
      !functions.includes('REMOTE_QUEUE_JOB_PATH'),
      'a constant would leave the HTTP map without a route'
    )
  })

  test('delegates the work to core rather than generating it', () => {
    const { functions } = serializeRemoteJobs(leaf)
    assert.ok(functions.includes('pikkuRemoteQueueJobFunc'))
    assert.ok(functions.includes('pikkuRemoteScheduledJobFunc'))
    assert.ok(
      functions.includes(
        "import { pikkuRemoteQueueJobFunc } from '@pikku/core/queue'"
      )
    )
    assert.ok(
      functions.includes(
        "import { pikkuRemoteScheduledJobFunc } from '@pikku/core/scheduler'"
      )
    )
    assert.ok(
      !functions.includes('runQueueJob') &&
        !functions.includes('runScheduledTask'),
      'the runners belong to core, not to generated source'
    )
  })

  test('guards both routes with the middleware core exports', () => {
    const { functions } = serializeRemoteJobs(leaf)
    assert.ok(
      functions.includes(
        "import { remoteJobsSecret } from '@pikku/core/middleware'"
      )
    )
    assert.equal(
      functions.split('middleware: [remoteJobsSecret]').length - 1,
      2,
      'both routes carry the guard'
    )
  })

  test('imports each wiring helper from its own leaf', () => {
    const { functions } = serializeRemoteJobs(leaf)
    assert.ok(
      functions.includes(
        "import { pikkuSessionlessFunc } from './function/index.js'"
      )
    )
    assert.ok(functions.includes("import { wireHTTP } from './http/index.js'"))
  })

  test('describes both payloads with zod schemas from the sibling module', () => {
    const { schemas, functions } = serializeRemoteJobs(leaf)
    assert.ok(schemas.includes("import { z } from 'zod'"))
    assert.ok(schemas.includes('export const RemoteQueueJob = z.object({'))
    assert.ok(schemas.includes('export const RemoteScheduledJob = z.object({'))
    assert.ok(functions.includes('input: RemoteQueueJob'))
    assert.ok(functions.includes('input: RemoteScheduledJob'))
    assert.ok(functions.includes("from './remote-jobs.schemas.gen.js'"))
    assert.ok(!functions.includes('pikkuSessionlessFunc<'))
  })

  test('imports the schemas by the name the command writes them under', () => {
    const { functions } = serializeRemoteJobs(leaf)
    const written = remoteJobsSchemasFile(
      '/app/.pikku/remote-jobs/remote-jobs.gen.ts'
    )
    assert.ok(
      functions.includes(
        `from './${written!.split('/').pop()!.replace('.ts', '.js')}'`
      )
    )
  })

  test('follows the routes file wherever a path override moves it', () => {
    assert.equal(
      remoteJobsSchemasFile('/app/generated/jobs/remote-jobs.gen.ts'),
      '/app/generated/jobs/remote-jobs.schemas.gen.ts'
    )
    assert.equal(remoteJobsSchemasFile(undefined), undefined)
  })

  test('keeps the schemas module free of anything but zod', () => {
    const { schemas } = serializeRemoteJobs(leaf)
    assert.ok(!schemas.includes('pikku-types.gen.js'))
    assert.ok(!schemas.includes('@pikku/core'))
  })
})
