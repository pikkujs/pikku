/** Exercise the actual CLI with a locally unpacked addon. No registry or provider is needed. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = fileURLToPath(new URL('.', import.meta.url))
const pkgRoot = resolve(process.argv[2] ?? 'node_modules/@pikku/addon-ai')
const pkg = JSON.parse(await readFile(join(pkgRoot, 'package.json'), 'utf8'))
assert.equal(pkg.name, '@pikku/addon-ai')
const root = resolve(here, '../..')
const cli = join(root, 'packages/cli/dist/bin/pikku.js')
const cwd = await mkdtemp(join(here, '.tmp-verify-'))
const write = (path, data) =>
  writeFile(
    join(cwd, path),
    typeof data === 'string' ? data : JSON.stringify(data, null, 2)
  )
const read = (path) => readFile(join(cwd, path), 'utf8')
function run(bin, ...args) {
  try {
    return execFileSync(bin, args, {
      cwd,
      encoding: 'utf8',
      timeout: 120000,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  } catch (error) {
    console.error(
      (String(error.stdout ?? '') + String(error.stderr ?? '')).slice(0, 3500)
    )
    throw new Error('Verification failed in ' + args.join(' '))
  }
}
const generate = () => run(process.execPath, cli, 'all')
const typecheck = () => run(join(root, 'node_modules/.bin/tsc'), '--noEmit')
async function configure(ai) {
  const manifest = JSON.parse(
    await readFile(join(here, 'package.json'), 'utf8')
  )
  manifest.name = '@pikku/ai-scaffold-verifier'
  if (ai)
    manifest[ai.remote ? 'devDependencies' : 'dependencies'][
      '@pikku/addon-ai'
    ] = pkg.version
  await write('package.json', manifest)
  await write('pikku.config.json', {
    tsconfig: './tsconfig.json',
    models: { assistant: 'fixture/approved' },
    scaffold: { ai },
    backends: { api: { filter: {} } },
  })
}
const path = 'src/scaffold/ai/ai.gen.ts'
try {
  await mkdir(join(cwd, 'node_modules/@pikku'), { recursive: true })
  await mkdir(join(cwd, 'src'))
  for (const file of ['services.ts', 'application-types.d.ts', 'assistant.ts'])
    await cp(join(here, 'src', file), join(cwd, 'src', file))
  await write('tsconfig.json', {
    compilerOptions: {
      target: 'ES2022',
      module: 'NodeNext',
      moduleResolution: 'NodeNext',
      types: ['node'],
      noEmit: true,
      strict: true,
      skipLibCheck: false,
      resolveJsonModule: true,
    },
    include: ['src/', '.pikku/**/*.ts'],
  })
  await configure(false)
  generate()
  assert.equal(existsSync(join(cwd, path)), false)
  typecheck()
  console.log('Disabled project generates without the addon installed')
  await cp(pkgRoot, join(cwd, 'node_modules/@pikku/addon-ai'), {
    recursive: true,
    filter: (f) => !f.includes('/node_modules/', pkgRoot.length),
  })
  await symlink(
    join(root, 'packages/services/kysely/node_modules/kysely'),
    join(cwd, 'node_modules/kysely'),
    'dir'
  )
  await symlink(
    join(root, 'packages/client-fetch'),
    join(cwd, 'node_modules/@pikku/fetch'),
    'dir'
  )
  // The verifier links only declared dependencies from the local workspace.
  assert.ok(pkg.dependencies['@pikku/schema-cfworker'])
  await symlink(
    join(root, 'packages/services/schema-cfworker'),
    join(cwd, 'node_modules/@pikku/schema-cfworker'),
    'dir'
  )
  await configure(true)
  generate()
  await write(
    'src/scaffold-check.ts',
    `
import type { ScopeId } from '#pikku/scopes/pikku-scopes.gen.js'
import type { SystemRoleName } from '#pikku/scopes/pikku-roles.gen.js'
import type { FlattenedRPCMap } from '#pikku/rpc/pikku-rpc-wirings-map.internal.gen.d.js'
import {createAIServices} from './scaffold/ai/ai.gen.js'
import type {GatewayTables} from '@pikku/addon-ai/database'
import type {Kysely} from 'kysely'
export const keyRole:SystemRoleName='aiKeyAdministrator'
export const scope:ScopeId='gateway:inference:invoke'
// @ts-expect-error No wildcard role.
export const unknown:SystemRoleName='aiRoot'
// @ts-expect-error The model surface cannot grant a credential.
export const wrongScope:ScopeId='gateway:models:issue'
export type ModelQuery=FlattenedRPCMap['ai:getModelCapabilities']['input']
// @ts-expect-error The financial coordinator is not an RPC.
export type NoSettlement=FlattenedRPCMap['ai:commit']
export const services=(db:Kysely<GatewayTables & {custom:{id:string}}>)=>
 createAIServices(db,{installationId:'test',writerId:'primary'})
`
  )
  const privateSource = await read(path)
  assert.doesNotMatch(
    privateSource,
    /wireHTTP|wireCLI|wireRemoteAddon|mcp:|expose:/
  )
  typecheck()
  console.log('Embedded registration is private')
  const originalServices = await read('src/services.ts')
  const originalTypes = await read('src/application-types.d.ts')
  await write(
    'src/services.ts',
    originalServices.replace(
      '      config,',
      '      config, aiGateway:existing.aiGateway!,'
    )
  )
  await write(
    'src/application-types.d.ts',
    "import type {Gateway,GatewaySession} from '@pikku/addon-ai/database'\n" +
      originalTypes
        .replace(
          'CoreUserSession {}',
          "CoreUserSession {ai?:GatewaySession['ai']}"
        )
        .replace(
          'CoreSingletonServices<Config> {}',
          'CoreSingletonServices<Config> {aiGateway:Gateway}'
        )
  )
  await write(
    'src/auth.ts',
    `
import { pikkuMiddleware, addGlobalMiddleware } from '#pikku/middleware'
const authorize = pikkuMiddleware(async ({aiGateway},{http,setInitialSession},next) => {
 const header=http?.request?.header('authorization')
 if(header?.startsWith('Bearer '))setInitialSession?.(await aiGateway.authenticate(header.slice(7)))
 await next()
})
addGlobalMiddleware([authorize])
`
  )
  await configure({ mcp: true, rpc: true, http: true, cli: true })
  const output = generate()
  const source = await read(path)
  assert.match(output, /5 HTTP routes/)
  assert.match(output, /5 MCP endpoints/)
  assert.match(source, /createAIServices/)
  generate()
  assert.equal(await read(path), source)
  await write(
    'src/strict-contract.ts',
    `
import type { EstimateCostInputBody, GetUsageSummaryInputBody } from '#pikku/http/pikku-http-wirings-map.gen.d.js'
export const estimate:EstimateCostInputBody={model:'x',inputTokens:10,outputTokens:20}
// @ts-expect-error a token count must be numeric
export const badBody:EstimateCostInputBody={model:'x',inputTokens:'x',outputTokens:20}
// @ts-expect-error dates must be epoch milliseconds
export const badUsage:GetUsageSummaryInputBody={from:'1',until:'2'}
`
  )
  typecheck()
  console.log(
    'Generated HTTP, RPC, MCP and CLI bindings are repeatable and typed'
  )
  await cp(join(here, 'fixture-runtime.mjs'), join(cwd, 'runtime.mjs'))
  run(process.execPath, '--import', 'tsx', 'runtime.mjs')
  console.log(
    'The generated host serves all five reads, scoped RPC, MCP discovery and CLI budget checks'
  )
  await write('src/services.ts', originalServices)
  await write('src/application-types.d.ts', originalTypes)
  await rm(join(cwd, 'src/strict-contract.ts'))
  await rm(join(cwd, 'src/auth.ts'))
  await rm(join(cwd, 'runtime.mjs'))
  await rm(join(cwd, 'src/scaffold-check.ts'))
  await configure({ remote: true })
  generate()
  assert.match(await read(path), /wireRemoteAddon/)
  assert.doesNotMatch(await read(path), /createGateway/)
  typecheck()
  console.log('Remote mode has only the server-side contract')
  await configure({ http: true, path: 'src/custom-ai.ts' })
  generate()
  assert.match(await read('src/custom-ai.ts'), /wireHTTP/)
  await rm(join(cwd, '.pikku'), { recursive: true })
  await configure(false)
  generate()
  assert.equal(existsSync(join(cwd, 'src/custom-ai.ts')), false)
  await rm(join(cwd, 'node_modules/@pikku/addon-ai'), { recursive: true })
  generate()
  assert.equal(existsSync(join(cwd, path)), false)
  typecheck()
  console.log('Disabling removes the binding in one pass')
} finally {
  await rm(cwd, { recursive: true, force: true })
}
