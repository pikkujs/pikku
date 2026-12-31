/**
 * Verifies `hostProvided` survives codegen → inspector → meta → generated JSON.
 *
 * The OAuth-proxy secrets and settings are supplied by the host, never by whoever
 * deploys the app, so a console must not ask for them. The CLI marks them in
 * the generated declarations; this reads the real generated meta to prove the
 * marker reaches `pikku-secrets-meta.gen.json` and `pikku-variables-meta.gen.json`,
 * and that what the app owns is not marked.
 */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { createScriptContent, ingestText } from './script-content.js'

const content = createScriptContent(
  join(process.cwd(), '.pikku-runtime', 'script-content')
)

const read = async (name: 'secrets' | 'variables') =>
  Object.values(
    JSON.parse(
      await ingestText(
        content,
        join(process.cwd(), `.pikku/${name}/pikku-${name}-meta.gen.json`)
      )
    ) as Record<string, Record<string, unknown>>
  )

const secrets = await read('secrets')
const variables = await read('variables')

const secret = (secretId: string) =>
  secrets.find((entry) => entry.secretId === secretId)
const variable = (variableId: string) =>
  variables.find((entry) => entry.variableId === variableId)

assert.equal(secret('OAUTH_PROXY_SECRET')?.hostProvided, true)
for (const id of [
  'OAUTH_PROXY_URL',
  'OAUTH_PROXY_PROVIDERS',
  'OAUTH_PROXY_KEY_ID',
]) {
  assert.equal(variable(id)?.hostProvided, true, `${id} is host-provided`)
}
console.log('✓ the OAuth proxy secret and settings carry hostProvided')

// A provider this app configures itself (providers.ts) is the app's own.
assert.ok(secret('GITHUB_OAUTH'), 'GITHUB_OAUTH is declared')
assert.equal(secret('GITHUB_OAUTH')?.hostProvided, undefined)
assert.equal(secret('BETTER_AUTH_SECRET')?.hostProvided, undefined)
console.log('✓ secrets the app owns are not marked host-provided')
