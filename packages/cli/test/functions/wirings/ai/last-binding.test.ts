import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pikkuMiddleware } from '../../../../src/functions/wirings/middleware/pikku-command-middleware.js'
import { pikkuCLI } from '../../../../src/functions/wirings/cli/pikku-command-cli.js'
import { pikkuCommandHTTP } from '../../../../src/functions/wirings/http/pikku-command-http-routes.js'
import { pikkuMCP } from '../../../../src/functions/wirings/mcp/pikku-command-mcp.js'

for (const [name, fn] of [
  ['middleware', pikkuMiddleware],
  ['http', pikkuCommandHTTP],
  ['cli', pikkuCLI],
  ['mcp', pikkuMCP],
] as const) {
  test(
    'removing the final ' +
      name +
      ' binding leaves no imports or discoverable metadata',
    async (t) => {
      const outDir = await mkdtemp(join(tmpdir(), 'pikku-removed-'))
      t.after(() => rm(outDir, { force: true, recursive: true }))
      const wiring = join(outDir, 'pikku-' + name + '-wirings.gen.ts')
      const meta = join(outDir, 'pikku-' + name + '-meta.gen.ts')
      const json = join(outDir, 'pikku-' + name + '-meta.gen.json')
      const verbose = join(outDir, 'pikku-' + name + '-meta-verbose.gen.json')
      const httpMapDeclarationFile = join(
        outDir,
        'pikku-http-wirings-map.gen.d.ts'
      )
      const clientFiles = {
        rpcWiringsFile: join(outDir, 'pikku-rpc.gen.ts'),
        fetchFile: join(outDir, 'pikku-fetch.gen.ts'),
        reactQueryFile: join(outDir, 'pikku-react-query.gen.ts'),
        realtimeFile: join(outDir, 'pikku-realtime.gen.ts'),
      }
      const config = {
        httpMapDeclarationFile,
        clientFiles,
        outDir,
        middlewareFile: wiring,
        middlewareGroupsMetaJsonFile: json,
        [name + 'WiringsFile']: wiring,
        [name + (name === 'mcp' ? 'Wirings' : 'Wiring') + 'MetaFile']: meta,
        [name + (name === 'mcp' ? 'Wirings' : 'Wiring') + 'MetaJsonFile']: json,
      }
      const paths =
        name === 'middleware'
          ? [wiring, json, verbose]
          : [wiring, meta, json, verbose]
      if (name === 'http')
        paths.push(httpMapDeclarationFile, ...Object.values(clientFiles))
      for (const file of paths) await writeFile(file, "import './was-here.js'")
      const getInspectorState = async () => ({
        http: { routeMiddleware: new Map() },
        middleware: {
          tagMiddleware: new Map(),
          definitions: {},
          instances: {},
        },
        channelMiddleware: { tagMiddleware: new Map(), definitions: {} },
        ...(name === 'middleware'
          ? {}
          : {
              [name]: {
                files: new Set(),
                meta: {},
                routeMiddleware: new Map(),
              },
            }),
        exportedContracts: { [name]: {} },
        mcpEndpoints: { toolsMeta: {}, promptsMeta: {}, resourcesMeta: {} },
      })
      await (fn as unknown as { func: Function }).func(
        { config, getInspectorState, logger: { debug() {} } },
        undefined,
        {}
      )
      assert.deepEqual(paths.filter(existsSync), [])
    }
  )
}
