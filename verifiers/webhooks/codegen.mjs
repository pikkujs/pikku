/**
 * Runs `pikku all` for this verifier and fails on any PKU492.
 *
 * The routes and the worker Pikku generates for a webhook source take input
 * that is `unknown` by design (whatever the provider sent, and the event's
 * data). A publish runs codegen with `--failOnError`, where PKU492 is an error,
 * so a PKU492 on that generated wiring stops every app with a webhook source
 * from publishing. This project trips other diagnostics on purpose, so it
 * cannot run under `--failOnError` itself; it checks PKU492 alone.
 */
import { spawnSync } from 'node:child_process'

const run = spawnSync('pikku', ['all'], { encoding: 'utf8', shell: true })
const output = `${run.stdout}${run.stderr}`
process.stdout.write(output)
if (run.status !== 0) process.exit(run.status ?? 1)
const unfollowed = output
  .split('\n')
  .filter((line) => line.includes('[PKU492]'))
if (unfollowed.length) {
  console.error(
    `\n✗ ${unfollowed.length} PKU492: generated wiring whose input or output says unknown is reported as a type the generator lost`
  )
  process.exit(1)
}
console.log('✓ no PKU492 on the webhook source routes or worker')
