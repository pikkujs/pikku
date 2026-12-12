// Asks npm, for every publishable package, whether this workflow run could
// publish it over trusted publishing, without publishing anything.
//
// It does the token exchange `npm publish` does: a GitHub id-token for the
// `npm:registry.npmjs.org` audience, posted to the package's exchange
// endpoint. npm answers 201 with a short-lived publish token (discarded here,
// never printed) or with the reason it refuses. `npm publish` swallows that
// reason and reports ENEEDAUTH, which is all a failed release shows.
//
// Run from `publish.yml` only: a trusted publisher is bound to that workflow
// file, so the same exchange from any other workflow is refused for every
// package and proves nothing.
//
//   bun scripts/npm-oidc-check.ts              # every publishable package
//   bun scripts/npm-oidc-check.ts @pikku/test  # just these
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const REGISTRY = 'https://registry.npmjs.org'

const findPackageJsons = (dir: string, out: string[] = []): string[] => {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist' || entry === '.deploy')
      continue
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) findPackageJsons(full, out)
    else if (entry === 'package.json') out.push(full)
  }
  return out
}

const publishable = findPackageJsons(join(ROOT, 'packages'))
  .map((file) => {
    try {
      return JSON.parse(readFileSync(file, 'utf8'))
    } catch {
      return null
    }
  })
  .filter((pkg) => pkg?.name && pkg.private !== true)
  .map((pkg) => pkg.name as string)
  .sort()

const requested = process.argv.slice(2)
const unknown = requested.filter((name) => !publishable.includes(name))
if (unknown.length) {
  console.error(`Not publishable packages: ${unknown.join(', ')}`)
  process.exit(1)
}
const names = requested.length ? requested : publishable

const requestUrl = process.env.ACTIONS_ID_TOKEN_REQUEST_URL
const requestToken = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN
if (!requestUrl || !requestToken) {
  console.error(
    'No GitHub id-token available: run this in a job with `id-token: write`.'
  )
  process.exit(1)
}

const idTokenResponse = await fetch(
  `${requestUrl}&audience=${encodeURIComponent('npm:registry.npmjs.org')}`,
  { headers: { Authorization: `Bearer ${requestToken}` } }
)
if (!idTokenResponse.ok) {
  console.error(`GitHub refused the id-token: ${idTokenResponse.status}`)
  process.exit(1)
}
const { value: idToken } = (await idTokenResponse.json()) as { value: string }

const refusals: string[] = []
for (const name of names) {
  const response = await fetch(
    `${REGISTRY}/-/npm/v1/oidc/token/exchange/package/${encodeURIComponent(name)}`,
    { method: 'POST', headers: { Authorization: `Bearer ${idToken}` } }
  )
  if (response.ok) {
    console.log(`ok       ${name}`)
    continue
  }
  const body = await response.text()
  let reason = body
  try {
    const parsed = JSON.parse(body)
    reason = parsed.message ?? parsed.error ?? body
  } catch {}
  console.log(`refused  ${name}: ${response.status} ${reason}`)
  refusals.push(name)
}

console.log(
  `\n${names.length - refusals.length}/${names.length} packages can publish from this workflow.`
)
if (refusals.length) {
  console.log(`Refused: ${refusals.join(', ')}`)
  process.exit(1)
}
