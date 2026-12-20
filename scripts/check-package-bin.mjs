#!/usr/bin/env node
// Fails if any publishable package's `bin` is not already in the form npm
// normalises it to.
//
// Why this is a gate: `npm publish` runs @npmcli/package-json's bin
// normalisation and, when it changes anything, prints
//   npm warn publish "bin[x]" script name bin/x.mjs was invalid and removed
// for a target like "./bin/x.mjs". The wording is misleading (the registry keeps
// the bin, as `bin/x.mjs`), but the warning means the committed package.json is
// not what is published, and `npm pkg fix` would rewrite it. Keep bin targets
// written the way npm stores them: no leading "./", forward slashes, and a
// target that does not escape the package.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, dirname, relative, posix } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT =
  process.env.PIKKU_GUARD_ROOT ??
  join(dirname(fileURLToPath(import.meta.url)), '..')

/** Mirrors secureAndUnixifyPath in @npmcli/package-json lib/normalize.js. */
const normalizeTarget = (ref) => {
  const secured = posix.join(
    '.',
    posix.join('/', String(ref).replace(/\\/g, '/'))
  )
  return secured.startsWith('./') ? '' : secured
}

const findPackageJsons = (dir, out = []) => {
  for (const entry of readdirSync(dir)) {
    if (
      ['node_modules', 'dist', '.deploy', '.pikku', '.next'].includes(entry)
    ) {
      continue
    }
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) findPackageJsons(full, out)
    else if (entry === 'package.json') out.push(full)
  }
  return out
}

const problems = []
let checked = 0

for (const file of findPackageJsons(join(ROOT, 'packages'))) {
  let pkg
  try {
    pkg = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    continue
  }
  if (pkg.private || !pkg.name || !pkg.bin) continue
  checked++

  const where = relative(ROOT, file)
  if (typeof pkg.bin === 'string') {
    if (normalizeTarget(pkg.bin) !== pkg.bin) {
      problems.push(
        `${where}: bin "${pkg.bin}" should be "${normalizeTarget(pkg.bin)}"`
      )
    }
    continue
  }
  for (const [name, target] of Object.entries(pkg.bin)) {
    const expected = typeof target === 'string' ? normalizeTarget(target) : ''
    if (!expected) {
      problems.push(`${where}: bin["${name}"] is invalid and npm drops it`)
    } else if (expected !== target) {
      problems.push(
        `${where}: bin["${name}"] is "${target}", should be "${expected}"`
      )
    }
    if (name !== posix.basename(name)) {
      problems.push(`${where}: bin["${name}"] is not a bare command name`)
    }
  }
}

if (problems.length > 0) {
  console.error(
    `npm would rewrite these bin entries on publish:\n  ${problems.join('\n  ')}`
  )
  process.exit(1)
}
console.log(`✓ ${checked} publishable packages: bin entries are publish-stable`)
