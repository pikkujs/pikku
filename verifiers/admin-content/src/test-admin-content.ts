/**
 * Verifies the admin addon's content functions against a real generated
 * project: the addon is wired with `globalContent`, the project declares its
 * buckets in pikku.config.json, and every call goes through the function
 * runner by its `admin:` name, so the scope gate, the forwarded `content` and
 * `metaService`, and the bucket check all run as they do in an app.
 */

import * as assert from 'node:assert'
import { rmSync } from 'node:fs'
import { Readable } from 'node:stream'
import { runPikkuFunc } from '@pikku/core/function'
import { MissingScopeError } from '@pikku/core/errors'
import { pikkuState } from '@pikku/core/state'
import { InMemoryGraphService } from '@pikku/core/graph'
import { InMemoryTimeSeriesService } from '@pikku/core/time-series'
import {
  contentRoot,
  createConfig,
  createSingletonServices,
  createWireServices,
} from './services.js'
import { requiredSingletonServices } from '../.pikku/pikku-services.gen.js'
import '../.pikku/pikku-bootstrap.gen.js'

const config = await createConfig()
const singletonServices = await createSingletonServices(config)
const content = singletonServices.content!

type Session = { userId: string; scopes: string[] }
const reader: Session = { userId: 'reader', scopes: ['admin:content:read'] }
const manager: Session = { userId: 'manager', scopes: ['admin:content'] }

const invoke = <Out>(
  name: string,
  data: unknown,
  session: Session,
  services = singletonServices
) =>
  runPikkuFunc<unknown, Out>('rpc', `admin:${name}`, `admin:${name}`, {
    singletonServices: services,
    createWireServices,
    data: () => data,
    wire: { session },
  })

const put = (key: string, visibility: 'private' | 'public') =>
  content.writeFile({
    bucket: 'files',
    key,
    visibility,
    stream: Readable.from([Buffer.from('sample')]),
  })

try {
  await put('welcome.txt', 'private')
  await put('reports/march.pdf', 'private')
  await put('reports/april.pdf', 'public')
  await put('logo.png', 'public')

  type Buckets = {
    available: boolean
    configKnown: boolean
    sizeLimit: string | null
    buckets: {
      name: string
      backends: string[]
      reachable: boolean
      files: number
      publicFiles: number
    }[]
  }
  const buckets = await invoke<Buckets>('contentListBuckets', null, reader)
  assert.equal(
    buckets.available,
    true,
    'the host content service reaches the addon'
  )
  assert.equal(
    buckets.configKnown,
    true,
    'the project config is read through metaService'
  )
  assert.equal(buckets.sizeLimit, '5mb')
  assert.deepEqual(
    buckets.buckets.map(
      ({ name, backends, reachable, files, publicFiles }) => ({
        name,
        backends,
        reachable,
        files,
        publicFiles,
      })
    ),
    [
      {
        name: 'files',
        backends: ['api'],
        reachable: true,
        files: 4,
        publicFiles: 2,
      },
      {
        name: 'avatars',
        backends: [],
        reachable: true,
        files: 0,
        publicFiles: 0,
      },
    ],
    'globalContent hands the addon the whole store, not a folder of its own'
  )
  console.log('✓ contentListBuckets lists the declared buckets and their files')

  type Folder = {
    prefix: string
    folders: {
      name: string
      prefix: string
      files: number
      publicFiles: number
      size: number
      lastModified: string
    }[]
    files: {
      name: string
      key: string
      visibility: string
      size: number
      lastModified: string
      contentType?: string
    }[]
  }
  const top = await invoke<Folder>(
    'contentListFolder',
    { bucket: 'files' },
    reader
  )
  assert.equal(top.folders.length, 1)
  const { lastModified, ...reports } = top.folders[0]!
  assert.deepStrictEqual(reports, {
    name: 'reports',
    prefix: 'reports/',
    files: 2,
    publicFiles: 1,
    size: 12,
  })
  assert.ok(Number.isFinite(Date.parse(lastModified)), 'folder last change')
  assert.deepEqual(
    top.files.map((file) => `${file.visibility}:${file.key}`),
    ['public:logo.png', 'private:welcome.txt']
  )
  console.log('✓ contentListFolder lists one level across both sides')

  const logo = top.files.find((file) => file.key === 'logo.png')
  assert.equal(logo?.size, 6, 'file size comes from the store')
  assert.ok(
    logo?.lastModified && !Number.isNaN(Date.parse(logo.lastModified)),
    'lastModified is an ISO date'
  )
  assert.equal(logo?.contentType, 'image/png')
  console.log('✓ contentListFolder reports size, last change and type')

  await assert.rejects(
    invoke('contentListFolder', { bucket: 'elsewhere' }, reader),
    /not a bucket this project declares/
  )
  console.log('✓ an undeclared bucket is refused')

  const link = await invoke<{ url: string; expiresInSeconds: number | null }>(
    'contentDownloadUrl',
    { bucket: 'files', key: 'logo.png', visibility: 'public' },
    reader
  )
  assert.deepEqual(link, {
    url: 'http://localhost:4000/content/_public/files/logo.png',
    expiresInSeconds: null,
  })
  console.log('✓ contentDownloadUrl returns the public link')

  await assert.rejects(
    invoke(
      'contentDeleteFile',
      { bucket: 'files', key: 'welcome.txt' },
      reader
    ),
    MissingScopeError,
    'deleting needs admin:content:manage'
  )
  console.log('✓ a read-only grant cannot delete')

  assert.deepEqual(
    await invoke(
      'contentDeleteFile',
      { bucket: 'files', key: 'welcome.txt' },
      manager
    ),
    { deleted: true }
  )
  assert.deepEqual(
    await invoke(
      'contentDeleteFolder',
      { bucket: 'files', prefix: 'reports' },
      manager
    ),
    { deleted: 2 }
  )
  assert.deepEqual(
    [
      ...(await content.listFilesByPrefix('files', '', 'private')),
      ...(await content.listFilesByPrefix('files', '', 'public')),
    ],
    ['logo.png']
  )
  console.log(
    '✓ contentDeleteFile and contentDeleteFolder remove what they name'
  )

  // The app uses neither, so wiring admin must not make it keep any.
  assert.equal(requiredSingletonServices.timeSeries, false)
  assert.equal(requiredSingletonServices.graph, false)
  const asked = pikkuState(
    '@pikku/addon-admin',
    'package',
    'requiredParentServices'
  )
  assert.ok(asked)
  assert.ok(asked.includes('content'))
  assert.ok(!asked.includes('timeSeries'))
  assert.ok(!asked.includes('graph'))
  const watcher: Session = {
    userId: 'watcher',
    scopes: ['admin:timeSeries:read', 'admin:graph:read'],
  }
  const none = {
    available: false,
    listable: false,
    scopes: [],
    nextCursor: null,
  }
  assert.deepEqual(await invoke('timeSeriesListScopes', {}, watcher), none)
  assert.deepEqual(await invoke('graphListRelations', {}, watcher), {
    available: false,
    listable: false,
    relations: [],
    nextCursor: null,
  })
  console.log('✓ admin asks no app for a time series or graph store')

  // The next call builds the addon's services again, as another app would.
  pikkuState('admin', 'package', 'singletonServices', null)
  const timeSeries = new InMemoryTimeSeriesService()
  await timeSeries.record(
    { name: 'shop', scope: 'berlin', series: 'visitors' },
    [{ at: 1, id: 'a', value: 7 }]
  )
  assert.deepEqual(
    await invoke('timeSeriesListScopes', {}, watcher, {
      ...singletonServices,
      timeSeries,
    }),
    {
      available: true,
      listable: true,
      scopes: [{ name: 'shop', scope: 'berlin' }],
      nextCursor: null,
    }
  )
  await assert.rejects(
    invoke('timeSeriesListScopes', {}, reader),
    MissingScopeError
  )
  console.log('✓ timeSeriesListScopes reads the store of an app that has one')

  pikkuState('admin', 'package', 'singletonServices', null)
  const graph = new InMemoryGraphService()
  const relation = {
    graph: 'social',
    scope: 'berlin',
    relation: 'follows',
    from: 'person',
    to: 'person',
  }
  await graph.connect(relation, 'alex', 'sam')
  const withGraph = { ...singletonServices, graph }
  assert.deepEqual(await invoke('graphListRelations', {}, watcher, withGraph), {
    available: true,
    listable: true,
    relations: [{ ...relation, temporal: false }],
    nextCursor: null,
  })
  const linked = { ...relation, temporal: false }
  assert.deepEqual(await invoke('graphEdges', linked, watcher, withGraph), {
    listable: true,
    edges: [{ from: 'alex', to: 'sam', since: null }],
    nextCursor: null,
  })
  await assert.rejects(
    invoke('graphEdges', linked, reader, withGraph),
    MissingScopeError
  )
  console.log('✓ graphEdges reads the graph of an app that has one')
} finally {
  rmSync(contentRoot, { recursive: true, force: true })
}
