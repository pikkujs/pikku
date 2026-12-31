/**
 * Verifier: `pikku scenario run --spawn --platform-services <module>` starts its
 * `pikku dev` with the module, so a scenario that reads a service only the
 * module supplies passes; without the option the same scenario fails.
 */

import { spawnSync } from 'child_process'
import { join } from 'path'

const PROJECT_DIR = process.cwd()
const REPO_ROOT = join(PROJECT_DIR, '..', '..')
const PIKKU_BIN = join(REPO_ROOT, 'packages', 'cli', 'dist', 'bin', 'pikku.js')

let failures = 0
const record = (name: string, error?: string) => {
  if (error) failures++
  console.log(`${error ? '✗' : '✓'} ${name}${error ? `\n    ${error}` : ''}`)
}

const run = (extra: string[]) => {
  const result = spawnSync(
    process.execPath,
    [
      PIKKU_BIN,
      'scenario',
      'run',
      'local',
      '--spawn',
      '--tags',
      'platform-services',
      ...extra,
    ],
    {
      cwd: PROJECT_DIR,
      encoding: 'utf-8',
      timeout: 240_000,
      maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, PIKKU_HOST_TAG: 'from-host' },
    }
  )
  return { code: result.status, output: `${result.stderr}${result.stdout}` }
}

// 1. No option: the server falls back to its defaults and the scenario fails.
{
  const without = run([])
  record(
    'without --platform-services the scenario sees no host service',
    without.code !== 0 && /the host tag was 'missing'/.test(without.output)
      ? undefined
      : `exit ${without.code}:\n${without.output.slice(-1500)}`
  )
}

// 2. Both spellings forward the module.
for (const flag of ['--platform-services', '--platformServices']) {
  const hosted = run([flag, './src/host/platform-services.ts'])
  record(
    `${flag} reaches the spawned server`,
    hosted.code === 0 &&
      /1\/1 scenarios passed/.test(hosted.output) &&
      !/Unknown option/.test(hosted.output)
      ? undefined
      : `exit ${hosted.code}:\n${hosted.output.slice(-1500)}`
  )
}

// 3. dev's own refusal reaches the user: a module that is not there.
{
  const missing = run(['--platform-services', './src/host/nope.ts'])
  record(
    "a module dev cannot find is refused by dev's own error",
    missing.code !== 0 && /was not found from/.test(missing.output)
      ? undefined
      : `exit ${missing.code}:\n${missing.output.slice(-1500)}`
  )
}

// 4. Without --spawn there is no dev to forward to, so it is refused.
{
  const result = spawnSync(
    process.execPath,
    [
      PIKKU_BIN,
      'scenario',
      'run',
      'local',
      '--platform-services',
      './src/host/platform-services.ts',
    ],
    { cwd: PROJECT_DIR, encoding: 'utf-8', timeout: 120_000 }
  )
  const output = `${result.stderr}${result.stdout}`
  record(
    '--platform-services without --spawn is refused',
    result.status !== 0 &&
      /applies to the `pikku dev` that --spawn starts/.test(output)
      ? undefined
      : `exit ${result.status}:\n${output.slice(-1500)}`
  )
}

process.exit(failures ? 1 : 0)
