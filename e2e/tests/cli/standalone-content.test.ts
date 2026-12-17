import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { StandaloneProviderAdapter } from '../../../packages/deploy/deploy-standalone/dist/index.js'

const signingKey = () => randomBytes(32).toString('base64url')
type Links = { upload: string; download: string; expired: string }

// Generate the same Bun entry as a deploy, under the recipe that installs the
// runtime dependencies. The fixture takes its URLs from the app's own service.
function build(dir: string, hosted: boolean) {
  const adapter = new StandaloneProviderAdapter({})
  const source = adapter.generateEntrySource({
    unit: { name: 'files', role: 'function' },
    unitDir: dir,
    bootstrapPath: './fixture.ts',
    configImport: "import { createConfig } from './fixture.ts'",
    configVar: 'createConfig',
    servicesImport: "import { createServices } from './fixture.ts'",
    servicesVar: 'createServices',
    singletonServicesImport: '',
    servicesType: 'Record<string, unknown>',
    mcpImport: '',
    mcpServerOption: '',
    content: { uploadUrlPrefix: '/upload', assetUrlPrefix: '/assets' },
    ...(hosted ? { platformServices: { importPath: './fixture.ts' } } : {}),
  } as Parameters<typeof adapter.generateEntrySource>[0])
  writeFileSync(join(dir, 'entry.ts'), source)
  writeFileSync(
    join(dir, 'fixture.ts'),
    `
    import { CFWorkerSchemaService } from '@pikku/schema-cfworker'
    import { LocalSecretService, LocalVariablesService } from '@pikku/core/services'
    export const serverLifecycle = undefined
    export const createConfig = () => ({content: {assetUrlPrefix: '/files'}})
    export const createPlatformServices = () => process.env.HOSTED_CONTENT
      ? {content: {hosted: true}}
      : {secrets: new LocalSecretService(new LocalVariablesService({PIKKU_CONTENT_SIGNING_KEY: process.env.HOST_KEY}))}
    export async function createServices(config, services) {
      const { content } = services
      if (!content.hosted) {
        const file = {bucket: 'docs', key: 'note.txt'}
        const {uploadUrl} = await content.getUploadURL({bucket: file.bucket, fileKey: file.key, contentType: 'text/plain'})
        await Bun.write('links.json', JSON.stringify({
          upload: uploadUrl,
          download: await content.getDownloadURL(file),
          expired: await content.getDownloadURL({...file, expiresInSeconds: -1})
        }))
      }
      return {...services, schema: new CFWorkerSchemaService(services.logger)}
    }
  `
  )
  execFileSync(
    'bun',
    ['build', 'entry.ts', '--target=bun', '--outfile=bundle.js'],
    { cwd: dir, stdio: 'pipe' }
  )
}

async function serve(
  dir: string,
  env: Record<string, string>,
  exercise?: (origin: string) => Promise<void>
) {
  const child = spawn('bun', ['--no-env-file', join(dir, 'bundle.js')], {
    cwd: dir,
    env: {
      PATH: process.env.PATH,
      HOST: '127.0.0.1',
      PORT: '0',
      PIKKU_DATA_DIR: dir,
      ...env,
    },
    stdio: 'pipe',
  })
  const exited = once(child, 'exit')
  const timer = setTimeout(() => child.kill('SIGKILL'), 15000)
  try {
    let output = ''
    const ready = new Promise<string>((resolve) => {
      const read = (chunk: Buffer) => {
        output += chunk.toString()
        const origin = output.match(
          /pikku: ready on (http:\/\/127\.0\.0\.1:\d+)\s/
        )
        if (origin) resolve(origin[1]!)
      }
      child.stdout.on('data', read)
      child.stderr.on('data', read)
    })
    const origin = await Promise.race([ready, exited.then(() => undefined)])
    for (const key of [env.HOST_KEY, env.PIKKU_CONTENT_SIGNING_KEY]) {
      if (key) assert.ok(!output.includes(key), 'startup disclosed a key')
    }
    if (!exercise) {
      assert.equal(origin, undefined)
      assert.equal(child.exitCode, 1)
      assert.match(output, /PIKKU_CONTENT_SIGNING_KEY/)
    } else {
      assert.ok(origin, output)
      await exercise(origin)
    }
  } finally {
    child.kill('SIGKILL')
    await exited
    clearTimeout(timer)
  }
}

test('standalone uploads and private reads survive restart but not key rotation', async (t) => {
  const dir = mkdtempSync(
    fileURLToPath(
      new URL('../../../recipes/functions/.content-', import.meta.url)
    )
  )
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const links = (): Links =>
    JSON.parse(readFileSync(join(dir, 'links.json'), 'utf8'))
  const env = { PIKKU_CONTENT_SIGNING_KEY: signingKey() }
  build(dir, false)
  await serve(dir, {})
  await serve(dir, { PIKKU_CONTENT_SIGNING_KEY: 'too-short' })
  await serve(dir, env, async (origin) => {
    const { upload, download, expired } = links()
    assert.ok(download.startsWith('/files/'))
    const put = { method: 'PUT', body: 'hello' }
    assert.equal((await fetch(origin + upload, put)).status, 200)
    assert.equal((await fetch(origin + download)).status, 200)
    assert.equal((await fetch(origin + expired)).status, 403)
    assert.equal((await fetch(origin + upload.split('?')[0], put)).status, 403)
    assert.equal((await fetch(origin + download.split('?')[0])).status, 403)
    assert.equal(
      (await fetch(origin + download.replace('note.txt', 'other.txt'))).status,
      403
    )
  })
  const first = links()
  await serve(dir, env, async (origin) => {
    assert.equal(await (await fetch(origin + first.download)).text(), 'hello')
    assert.equal(
      (await fetch(origin + first.upload, { method: 'PUT', body: 'again' }))
        .status,
      200
    )
  })
  build(dir, true)
  // Missing host secret must never fall back to a valid process secret.
  await serve(dir, env)
  await serve(dir, { ...env, HOST_KEY: signingKey() }, async (origin) => {
    assert.equal((await fetch(origin + first.download)).status, 403)
    assert.equal(
      (await fetch(origin + first.upload, { method: 'PUT', body: 'old' }))
        .status,
      403
    )
    assert.equal(await (await fetch(origin + links().download)).text(), 'again')
  })
  await serve(dir, { HOSTED_CONTENT: '1' }, async (origin) => {
    assert.equal((await fetch(origin + first.download)).status, 404)
  })
})
