/**
 * A harness run on a KyselyWorkflowService over a SQLite file (fixtures/harness-run-process.ts),
 * killed with SIGKILL during the lint gate, during the agent of attempt 2, or between the fix
 * commit and the step that records it, and driven again by a new process on the same file, ends
 * `done` with the feedback history and the commits (tree and subject) of an uninterrupted run: one
 * agent commit per attempt, one fix commit, one `markDone`. The tool the killed gate was running is
 * in its own process group, so it outlives the process, and the gate run again stops it by its lock.
 *
 * The new process drives the run with `runWorkflowJob`, as a recovery pass would, with leases in
 * memory: no lease of the killed process holds it back. Everything is under the repo's `.tmp/`.
 */
import { isAlive } from '../../src/engine/process-group.js'
import assert from 'node:assert/strict'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { after, before, test } from 'node:test'
import type { RunInput } from './fixtures/harness-run-process.js'
import { REPO_ROOT } from './test-support.js'

const DRIVER = join(
  dirname(fileURLToPath(import.meta.url)),
  'fixtures',
  'harness-run-process.ts'
)
const SCRIPT = 'lint-then-clean'
const SHORT_ID = 'k3x9'

mkdirSync(join(REPO_ROOT, '.tmp'), { recursive: true })
const dir = mkdtempSync(join(REPO_ROOT, '.tmp', 'harness-run-restart-'))
const live = new Set<ChildProcess>()
const held: number[] = []

const stopHeld = () => {
  for (const pid of held.splice(0))
    try {
      process.kill(pid, 'SIGTERM')
    } catch {}
}

after(() => {
  for (const child of live) child.kill('SIGKILL')
  stopHeld()
  rmSync(dir, { recursive: true, force: true })
})

const ledger = (): string[] => {
  try {
    return readFileSync(join(dir, 'ledger.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line).key)
  } catch {
    return []
  }
}
const count = (key: string) => ledger().filter((entry) => entry === key).length

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))

const waitFor = async (check: () => boolean, what: string, ms = 30_000) => {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    if (check()) return
    await sleep(50)
  }
  assert.fail(`Timed out waiting for ${what}: ${JSON.stringify(ledger())}`)
}

const git = (repo: string, args: string[]) =>
  execFileSync('git', args, { cwd: repo, encoding: 'utf8' })

/** A repo on a changeset branch cut from main. */
const throwawayRepo = (name: string) => {
  const repo = join(dir, name)
  mkdirSync(join(repo, 'src'), { recursive: true })
  git(repo, ['init', '-q', '-b', 'main'])
  git(repo, ['config', 'user.name', 'Harness Test'])
  git(repo, ['config', 'user.email', 'harness-test@example.invalid'])
  git(repo, ['config', 'commit.gpgsign', 'false'])
  writeFileSync(join(repo, 'README.md'), 'repo\n')
  writeFileSync(join(repo, 'src/a.ts'), 'export const a = 0;\n')
  git(repo, ['add', '-A'])
  git(repo, ['commit', '-q', '-m', 'init'])
  git(repo, ['checkout', '-q', '-b', 'changeset/test'])
  return repo
}

/** The pids of the tools a gate is running, from their locks in the gate's scratch dir. */
const toolPids = (repo: string, gate: string) => {
  const locks = join(repo, '.git', 'pikku-harness', gate, 'tools')
  return existsSync(locks)
    ? readdirSync(locks).map((name) => Number(name.replace(/\.lock$/, '')))
    : []
}

/** Tree and subject of every commit, oldest first: equal for equal work, whatever the dates. */
const commits = (repo: string) =>
  git(repo, ['log', '--reverse', '--format=%T %s']).trim().split('\n')

type Driven = {
  process: ChildProcess
  runId: Promise<string>
  /** The run's end: `{ status, output }`. */
  end: Promise<{ status: string; output: any }>
}

/** A driver process: a new run when `input` is given, otherwise run `runId` again. */
const drive = (env: {
  RUN_INPUT?: string
  RUN_ID?: string
  ANSWER?: string
}): Driven => {
  const child = spawn(process.execPath, [DRIVER], {
    env: { ...process.env, RUN_DIR: dir, ...env },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  live.add(child)
  child.once('exit', () => live.delete(child))
  let gotId: (id: string) => void
  let gotEnd: (end: { status: string; output: any }) => void
  const runId = new Promise<string>((done) => (gotId = done))
  const end = new Promise<{ status: string; output: any }>(
    (done) => (gotEnd = done)
  )
  createInterface({ input: child.stdout! }).on('line', (line) => {
    if (line.startsWith('run ')) gotId(line.slice(4))
    if (line.startsWith('output ')) gotEnd(JSON.parse(line.slice(7)))
  })
  return { process: child, runId, end }
}

const start = (changeId: string, repo: string, script: string) =>
  drive({
    RUN_INPUT: JSON.stringify({
      worktree: repo,
      changeId,
      shortId: SHORT_ID,
      tries: 3,
      script,
    } satisfies RunInput),
  })

const kill = async (driven: Driven) => {
  const exited = new Promise((done) => driven.process.once('exit', done))
  driven.process.kill('SIGKILL')
  await exited
  stopHeld()
  await sleep(200)
}

const finished = async (driven: Driven) => {
  const { status, output } = await driven.end
  assert.equal(status, 'completed', JSON.stringify(output))
  return output
}

/** The output and commits of the change with nothing interrupted. */
let baseline: { output: any; commits: string[] }

/** What every run must end with, killed or not. */
const assertSameEnd = (changeId: string, repo: string, output: any) => {
  assert.equal(output.status, 'done')
  assert.equal(output.attempts, 2)
  assert.deepEqual(output.feedbackHistory, baseline.output.feedbackHistory)
  assert.deepEqual(commits(repo), baseline.commits)
  assert.equal(count(`done:${changeId}`), 1, 'markDone effects')
  assert.equal(git(repo, ['status', '--porcelain', '-uall']), '')
}

before(async () => {
  const repo = throwawayRepo('baseline')
  const output = await finished(start('c-baseline', repo, SCRIPT))
  baseline = { output, commits: commits(repo) }
})

test('an uninterrupted run is done on attempt 2 with one fix commit', () => {
  const { output } = baseline
  assert.equal(output.status, 'done')
  assert.equal(output.attempts, 2)
  assert.equal(output.feedbackHistory.length, 1)
  assert.match(
    output.feedbackHistory[0],
    /^Attempt 1 did not pass the gates\. Fix these findings:\n\nlint \(1\):\n- src\/a\.ts:2 \[high\] eslint\/no-debugger: /
  )
  assert.deepEqual(
    baseline.commits.map((line) => line.slice(41)),
    [
      'init',
      `feat(agent): #${SHORT_ID} attempt 1`,
      `style(fakefmt): #${SHORT_ID} apply fakefmt fixes (attempt 1)`,
      `feat(agent): #${SHORT_ID} attempt 2`,
    ]
  )
  assert.equal(count('agent:1:c-baseline'), 1)
  assert.equal(count('agent:2:c-baseline'), 1)
  assert.equal(count('gate:lint:1:c-baseline'), 1)
  assert.equal(count('done:c-baseline'), 1)
})

test('killed during the lint gate, the run ends as the uninterrupted one', async () => {
  const changeId = 'c-kill-lint'
  const repo = throwawayRepo(changeId)
  const first = start(changeId, repo, `${SCRIPT}+hold-lint-1`)
  const runId = await first.runId
  await waitFor(() => count(`hold:lint-1:${changeId}`) === 1, 'the lint hold')
  await waitFor(
    () => toolPids(repo, 'lint').length === 1,
    "the held tool's lock"
  )
  const [tool] = toolPids(repo, 'lint')
  try {
    await sleep(300)
    await kill(first)
    assert.ok(await isAlive(tool!), 'the tool outlived the process')
    assertSameEnd(changeId, repo, await finished(drive({ RUN_ID: runId })))
    assert.equal(await isAlive(tool!), false, 'the run again stopped the tool')
    assert.deepEqual(toolPids(repo, 'lint'), [])
  } finally {
    try {
      process.kill(-tool!, 'SIGTERM')
    } catch {}
  }
  assert.equal(count(`gate:lint:1:${changeId}`), 2, 'the caught gate ran again')
  assert.equal(
    count(`agent:1:${changeId}`),
    1,
    'the settled agent step did not'
  )
  assert.equal(count(`agent:2:${changeId}`), 1)
})

test('killed during the agent of attempt 2, the run ends as the uninterrupted one', async () => {
  const changeId = 'c-kill-agent'
  const repo = throwawayRepo(changeId)
  const first = start(changeId, repo, `${SCRIPT}+hold-agent-2`)
  const runId = await first.runId
  await waitFor(() => count(`hold:agent-2:${changeId}`) === 1, 'the agent hold')
  await sleep(300)
  await kill(first)
  assertSameEnd(changeId, repo, await finished(drive({ RUN_ID: runId })))
  assert.equal(count(`agent:2:${changeId}`), 2, 'the caught agent ran again')
  assert.equal(count(`agent:1:${changeId}`), 1)
  assert.equal(count(`gate:lint:1:${changeId}`), 1)
  assert.equal(count(`gate:lint:2:${changeId}`), 1)
})

test('killed after the fix commit, before its step is recorded, the run ends as the uninterrupted one', async () => {
  const changeId = 'c-kill-fix-commit'
  const repo = throwawayRepo(changeId)
  // Holds the engine's fix commit (made with --no-verify, which still runs post-commit) once,
  // after git has written it and before the step returns.
  const marker = join(repo, '.git', 'held-fix-commit')
  const hook = join(repo, '.git', 'hooks', 'post-commit')
  writeFileSync(
    hook,
    `#!/bin/sh\ngit log -1 --format=%s | grep -q '^style(' || exit 0\n[ -e '${marker}' ] && exit 0\necho $$ > '${marker}'\nexec sleep 120\n`
  )
  chmodSync(hook, 0o755)
  const first = start(changeId, repo, SCRIPT)
  const runId = await first.runId
  await waitFor(
    () => existsSync(marker) && readFileSync(marker, 'utf8').trim() !== '',
    'the fix commit hold'
  )
  held.push(Number(readFileSync(marker, 'utf8').trim()))
  await sleep(300)
  assert.match(git(repo, ['log', '-1', '--format=%s']), /^style\(/)
  await kill(first)
  assertSameEnd(changeId, repo, await finished(drive({ RUN_ID: runId })))
  assert.equal(count(`agent:1:${changeId}`), 1)
  assert.equal(
    count(`gate:lint:1:${changeId}`),
    1,
    'the gate after the commit ran once'
  )
})

test("a run suspended on a question resumes after restart without re-running attempt 1's agent", async () => {
  const changeId = 'c-ask'
  const repo = throwawayRepo(changeId)
  const first = start(changeId, repo, 'ask-then-clean')
  const runId = await first.runId
  const parked = await first.end
  assert.equal(parked.status, 'suspended')
  assert.equal(count(`agent:1:${changeId}`), 1)
  assert.equal(count(`agent:2:${changeId}`), 0)
  const output = await finished(drive({ RUN_ID: runId, ANSWER: 'Blue' }))
  assert.equal(output.status, 'done')
  assert.equal(output.attempts, 2)
  assert.deepEqual(output.feedbackHistory, ['The person answered:\nBlue'])
  assert.equal(count(`agent:1:${changeId}`), 1, 'attempt 1 did not run again')
  assert.equal(count(`agent:2:${changeId}`), 1)
  assert.equal(count(`done:${changeId}`), 1, 'markDone effects')
  assert.equal(git(repo, ['status', '--porcelain', '-uall']), '')
})
