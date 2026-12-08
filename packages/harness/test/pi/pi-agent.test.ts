import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { constants, realpathSync } from 'node:fs'
import {
  access,
  appendFile,
  mkdir,
  readdir,
  readFile,
  rm,
  writeFile,
  symlink,
} from 'node:fs/promises'
import { delimiter, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { after, describe, test } from 'node:test'
import {
  groupAlive,
  isAlive,
  processStartTime,
  stopGroup,
  writeLock,
} from '../../src/engine/process-group.js'
import { HarnessInfraError } from '../../src/engine/finding.js'
import { gitIn } from '../../src/engine/git.js'
import {
  DEFAULT_PI_TOOLS,
  piAgent,
  piSessionId,
  type PiAgentEvent,
  type PiAgentOptions,
} from '../../src/pi/pi-agent.js'
import { piSession } from '../../src/pi/pi-session.js'
import { piProfile } from '../../src/pi/profile.js'
import { piSteering } from '../../src/pi/steering.js'
import {
  isProviderAuth,
  isProviderLimit,
  providerRefusalOf,
  retryAfterMsOf,
} from '../../src/engine/provider-limit.js'
import {
  harnessRun,
  removeThrowaways,
  throwawayRepo,
} from '../engine/test-support.js'
import { lintGate } from '../engine/fixtures/gates.js'

after(removeThrowaways)

const here = dirname(fileURLToPath(import.meta.url))
const FAKE_PI = join(here, 'fixtures', 'fake-pi.mjs')
const FAKE_ENV = ['FAKE_PI_LOG', 'FAKE_PI_SCRIPT', 'FAKE_PI_PIDS']

/** A real node, not the test runner's own binary. */
const findNode = async () => {
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    const path = join(dir, 'node')
    try {
      await access(path, constants.X_OK)
      return realpathSync(path)
    } catch {
      // next
    }
  }
  throw new Error('no node on PATH')
}
const NODE = await findNode()

const resolveModel = () => ({ provider: 'openai', model: 'gpt-6.2-sol' })

type Step = Record<string, unknown>
type Call = {
  call: number
  sessionId: string
  sessionDir: string
  provider: string
  model: string
  tools: string | null
  skills: string[]
  systemPrompt: string | null
  flags: string[]
  files: string[]
  message: string
  history: string[]
  envKeys: string[]
  fork: string | null
  images: string[]
}

const CHANGE_PROMPT = 'Build #k3x9: add a greeting.'

/** A throwaway repo, a script for the fake pi, and a piAgent wired to both. */
const setup = async (
  script: Step[],
  extra: Partial<PiAgentOptions> = {},
  files: Record<string, string> = {}
) => {
  const repo = await throwawayRepo(files)
  // the builder works on a changeset branch cut from main, which the gates judge against
  await gitIn(repo)(['checkout', '-q', '-b', 'changeset/test'])
  const gitDir = join(repo, '.git')
  const log = join(gitDir, 'fake-pi.log')
  const scriptPath = join(gitDir, 'fake-pi-script.json')
  const pids = join(gitDir, 'fake-pi-pids.json')
  await writeFile(scriptPath, JSON.stringify(script))
  const events: PiAgentEvent[] = []
  const options: PiAgentOptions = {
    worktree: repo,
    nodePath: NODE,
    piCli: FAKE_PI,
    sessionName: 'cs_abc',
    epoch: 'run-1',
    prompt: CHANGE_PROMPT,
    resolveModel,
    needsAnswer: async () => false,
    allowEnv: FAKE_ENV,
    env: { FAKE_PI_LOG: log, FAKE_PI_SCRIPT: scriptPath, FAKE_PI_PIDS: pids },
    killGraceMs: 300,
    onEvent: (event) => events.push(event),
    ...extra,
  }
  const calls = async (): Promise<Call[]> =>
    (await readFile(log, 'utf8').catch(() => ''))
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line))
  const sessionDir = join(gitDir, 'pikku-harness', 'pi-sessions')
  return {
    repo,
    agent: piAgent(options),
    events,
    calls,
    sessionDir,
    lockPath: join(gitDir, 'pikku-harness', 'pi.lock'),
    pids: async (): Promise<number[]> =>
      JSON.parse(await readFile(pids, 'utf8')),
  }
}

const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false
  )

const allDead = async (pids: number[]) => {
  const until = Date.now() + 3_000
  while (Date.now() < until) {
    const alive = await Promise.all(pids.map(isAlive))
    if (!alive.some(Boolean)) return true
    await new Promise((done) => setTimeout(done, 50))
  }
  return false
}

const commitStep = (path: string, content: string, subject: string): Step => ({
  mode: 'ok',
  writes: { [path]: content },
  commit: subject,
})

const FINDINGS =
  'Attempt 1 did not pass the gates. Fix these findings:\n\nlint (1):\n- src/a.ts:2 [high] eslint/no-debugger: `debugger` statement is not allowed'

describe('piAgent sessions', () => {
  test('attempt 2 resumes the session with the findings and attaches named images', async () => {
    const t = await setup([
      commitStep('src/a.ts', 'export const a = 1\n', 'feat: #k3x9 greeting'),
      { mode: 'ok' },
    ])
    assert.deepEqual(await t.agent({ attempt: 1 }), {
      outcome: 'done',
      sessionId: 'cs_abc-run-1',
      usage: {
        inputTokens: 10,
        outputTokens: 2,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        cost: 0,
        messages: 1,
      },
      // Pi's last words
      text: 'working',
    })
    await mkdir(join(t.repo, '.pikku/compare'), { recursive: true })
    await writeFile(join(t.repo, '.pikku/compare/home.png'), 'png')
    const feedback = `${FINDINGS}\n- pages: see .pikku/compare/home.png and /etc/hostname.png`
    const second = await t.agent({ attempt: 2, feedback })
    assert.equal(second.outcome, 'done')
    const [first, resumed] = await t.calls()
    assert.equal(first!.message, CHANGE_PROMPT)
    assert.deepEqual(first!.history, [])
    assert.equal(resumed!.sessionId, first!.sessionId)
    assert.equal(resumed!.sessionDir, t.sessionDir)
    assert.deepEqual(resumed!.history, [CHANGE_PROMPT])
    assert.ok(resumed!.message.startsWith(feedback))
    assert.deepEqual(resumed!.files, [join(t.repo, '.pikku/compare/home.png')])
    assert.deepEqual(
      t.events.filter((e) => e.type === 'start').map((e) => e.mode),
      ['new', 'resume']
    )
    assert.equal(await exists(t.lockPath), false)
  })

  test('a wiped session starts fresh with the change, the git log and the findings', async () => {
    const t = await setup([
      commitStep('src/a.ts', 'export const a = 1\n', 'feat: #k3x9 greeting'),
      { mode: 'ok' },
    ])
    await t.agent({ attempt: 1 })
    await rm(t.sessionDir, { recursive: true })
    assert.equal(
      (await t.agent({ attempt: 2, feedback: FINDINGS })).outcome,
      'done'
    )
    const fresh = (await t.calls())[1]!
    assert.deepEqual(fresh.history, [])
    assert.ok(fresh.message.startsWith(CHANGE_PROMPT))
    assert.match(fresh.message, /^[0-9a-f]{7,} feat: #k3x9 greeting$/m)
    assert.match(fresh.message, /^[0-9a-f]{7,} init$/m)
    assert.ok(fresh.message.includes(FINDINGS))
    assert.ok(
      t.events.some(
        (e) => e.type === 'session-fallback' && /missing/.test(e.reason)
      )
    )
  })

  test('a session Pi cannot load is moved aside and replaced by a fresh start', async () => {
    const t = await setup([
      commitStep('src/a.ts', 'export const a = 1\n', 'feat: #k3x9 greeting'),
      { mode: 'ok' },
      { mode: 'ok' },
    ])
    await t.agent({ attempt: 1 })
    const [file] = await readdir(t.sessionDir)
    await appendFile(join(t.sessionDir, file!), '{"type":"corrupt"}\n')
    assert.equal(
      (await t.agent({ attempt: 2, feedback: FINDINGS })).outcome,
      'done'
    )
    const calls = await t.calls()
    // the second call is the resume Pi refused; it never got to log, so the fresh start is call 2
    assert.equal(calls.length, 2)
    assert.ok(calls[1]!.message.startsWith(CHANGE_PROMPT))
    assert.ok(calls[1]!.message.includes(FINDINGS))
    const names = await readdir(t.sessionDir)
    assert.ok(names.some((name) => name.includes('.jsonl.unloadable-')))
    assert.deepEqual(
      t.events.filter((e) => e.type === 'start').map((e) => e.mode),
      ['new', 'resume', 'fresh-restart']
    )
  })

  test('the session id carries the session name and the worktree epoch, in Pi’s alphabet', () => {
    assert.match(piSessionId('cs/abc', 'run 7'), /^cs-abc-run-7-[0-9a-f]{8}$/)
    assert.notEqual(piSessionId('cs/abc', 'e'), piSessionId('cs-abc', 'e'))
    assert.equal(piSessionId('cs-abc', 'e'), 'cs-abc-e')
    assert.match(piSessionId('_cs', 'r_'), /^cs-r-[0-9a-f]{8}$/)
  })
})

describe('piAgent launch', () => {
  test('every line Pi prints reaches onLine', async () => {
    const lines: string[] = []
    const t = await setup([{ mode: 'ok' }], {
      onLine: (line) => lines.push(line),
    })
    await t.agent({ attempt: 1 })
    const types = lines.map((line) => JSON.parse(line).type)
    assert.deepEqual(types.slice(0, 2), ['session', 'agent_start'])
    assert.equal(types.at(-1), 'agent_end')
  })

  test('the default alias is resolved and passed to Pi', async () => {
    const t = await setup([{ mode: 'ok' }])
    await t.agent({ attempt: 1 })
    const [call] = await t.calls()
    assert.equal(call!.provider, 'openai')
    assert.equal(call!.model, 'gpt-6.2-sol')
    for (const flag of [
      '-p',
      '--approve',
      '--mode',
      '--session-id',
      '--session-dir',
    ])
      assert.ok(call!.flags.includes(flag), flag)
  })

  test('a custom model map, skills and system prompt reach Pi', async () => {
    const t = await setup([{ mode: 'ok' }], {
      model: 'cheap',
      resolveModel: (alias) => {
        if (alias !== 'cheap')
          throw new Error(`No model for the alias ${alias}`)
        return { provider: 'openai', model: 'gpt-6-luna' }
      },
      skills: ['/skills/changes'],
      systemPrompt: 'Route prompt',
    })
    await t.agent({ attempt: 1 })
    const [call] = await t.calls()
    assert.equal(call!.model, 'gpt-6-luna')
    assert.deepEqual(call!.skills, ['/skills/changes'])
    assert.ok(call!.flags.includes('--no-skills'))
    assert.equal(call!.systemPrompt, 'Route prompt')
    const unknown = await setup([{ mode: 'ok' }], {
      model: 'nope',
      resolveModel: (alias) => {
        throw new Error(`No model for the alias ${alias}`)
      },
    })
    await assert.rejects(
      unknown.agent({ attempt: 1 }),
      /No model for the alias nope/
    )
  })

  test('Pi gets the allowed variables and no other secret', async () => {
    process.env.HARNESS_UNRELATED_SECRET = 'not-for-pi'
    process.env.OPENAI_API_KEY = 'test-placeholder-not-a-key'
    try {
      const t = await setup([{ mode: 'ok' }], {
        allowEnv: [...FAKE_ENV, 'OPENAI_API_KEY'],
      })
      await t.agent({ attempt: 1 })
      const [call] = await t.calls()
      assert.ok(call!.envKeys.includes('OPENAI_API_KEY'))
      assert.ok(!call!.envKeys.includes('HARNESS_UNRELATED_SECRET'))
      const allowed = new Set([
        'PATH',
        'HOME',
        'LANG',
        'LC_ALL',
        'NO_COLOR',
        'FORCE_COLOR',
        // macOS adds it to every child
        '__CF_USER_TEXT_ENCODING',
        'OPENAI_API_KEY',
        ...FAKE_ENV,
      ])
      assert.deepEqual(
        call!.envKeys.filter((key) => !allowed.has(key)),
        []
      )
    } finally {
      delete process.env.HARNESS_UNRELATED_SECRET
      delete process.env.OPENAI_API_KEY
    }
  })

  test('needs-answer after a clean exit when the agent parked a question, else done', async () => {
    const parked = await setup([{ mode: 'ok' }], {
      needsAnswer: async () => true,
    })
    assert.equal((await parked.agent({ attempt: 1 })).outcome, 'needs-answer')
    const built = await setup([{ mode: 'ok' }])
    assert.equal((await built.agent({ attempt: 1 })).outcome, 'done')
  })

  test('a non-zero exit or a model error is failed and needsAnswer is not asked', async () => {
    let asked = 0
    const needsAnswer = async () => (asked++, true)
    const crashed = await setup([{ mode: 'exit', code: 3, stderr: 'boom' }], {
      needsAnswer,
    })
    assert.equal((await crashed.agent({ attempt: 1 })).outcome, 'failed')
    const errored = await setup([{ mode: 'error', error: 'model broke' }], {
      needsAnswer,
    })
    assert.equal((await errored.agent({ attempt: 1 })).outcome, 'failed')
    assert.equal(asked, 0)
    const exit = errored.events.find((e) => e.type === 'exit')
    assert.match(String(exit?.type === 'exit' && exit.error), /^model broke/)
  })

  test("only what Pi itself says ended the run makes it a provider that cannot be reached: a tool's failed fetch in stderr is an ordinary failure", async () => {
    const noisy = await setup([
      {
        mode: 'exit',
        code: 1,
        stderr: 'tool: fetch failed for https://example.com (ENOTFOUND)',
      },
    ])
    assert.equal((await noisy.agent({ attempt: 1 })).outcome, 'failed')
    const down = await setup([
      {
        mode: 'error',
        error: 'fetch failed: getaddrinfo ENOTFOUND chatgpt.com',
      },
    ])
    await assert.rejects(
      down.agent({ attempt: 1 }),
      (error: unknown) =>
        error instanceof HarnessInfraError &&
        error.kind === 'provider-limit' &&
        error.message.startsWith('The model provider could not be reached')
    )
  })

  test('usage is summed over the JSONL messages', async () => {
    const t = await setup([
      {
        mode: 'ok',
        usage: [
          { input: 100, output: 20, cacheRead: 7, cost: 0.5 },
          { input: 50, output: 5, cost: 0.25 },
        ],
      },
    ])
    const result = (await t.agent({ attempt: 1 })) as unknown as {
      usage: Record<string, number>
    }
    assert.deepEqual(result.usage, {
      inputTokens: 150,
      outputTokens: 25,
      cacheReadTokens: 7,
      cacheWriteTokens: 0,
      cost: 0.75,
      messages: 2,
    })
    assert.equal(t.events.filter((e) => e.type === 'usage').length, 2)
  })
})

describe('piAgent robustness', () => {
  test('an observer that throws does not stop the attempt', async () => {
    const t = await setup([{ mode: 'ok' }], {
      onEvent: () => {
        throw new Error('observer')
      },
    })
    assert.equal((await t.agent({ attempt: 1 })).outcome, 'done')
    assert.equal(await exists(t.lockPath), false)
  })

  test('a question check that never answers ends with the call’s time', async () => {
    const t = await setup([{ mode: 'ok' }], {
      totalMs: 4_000,
      needsAnswer: () => new Promise<boolean>(() => {}),
    })
    assert.equal((await t.agent({ attempt: 1 })).outcome, 'failed')
    const stop = t.events.find((e) => e.type === 'stop')
    assert.equal(stop?.type === 'stop' && stop.reason, 'timeout')
  })

  test('left-over image files are not attached, and evidence is capped', async () => {
    const t = await setup([{ mode: 'ok' }, { mode: 'ok' }])
    const names = Array.from({ length: 12 }, (_, i) => `shot-${i}.png`)
    for (const name of [...names, 'left.jpg'])
      await writeFile(join(t.repo, name), 'png')
    await t.agent({ attempt: 1 })
    await t.agent({
      attempt: 2,
      feedback: [
        '- left.jpg [high] harness/uncommitted: uncommitted changes: commit them',
        `- pages: see ${names.join(' ')}`,
      ].join('\n'),
    })
    assert.deepEqual(
      (await t.calls()).at(-1)!.files,
      names.slice(0, 8).map((name) => join(t.repo, name))
    )
  })

  test('a linked image that points out of the worktree is not attached', async () => {
    const t = await setup([{ mode: 'ok' }, { mode: 'ok' }])
    await t.agent({ attempt: 1 })
    const outside = await throwawayRepo({ 'secret.png': 'png' })
    await symlink(join(outside, 'secret.png'), join(t.repo, 'linked.png'))
    await t.agent({ attempt: 2, feedback: 'see linked.png' })
    assert.deepEqual((await t.calls())[1]!.files, [])
  })

  test('what Pi started and left holding its output does not hold up a finished turn', async () => {
    const t = await setup([{ mode: 'ok', linger: true }], { quietMs: 0 })
    const started = Date.now()
    assert.equal((await t.agent({ attempt: 1 })).outcome, 'done')
    assert.ok(Date.now() - started < 8_000)
  })
})

describe('piAgent process control', () => {
  test('a quiet stall stops the whole process group', async () => {
    // Quiet long enough for a loaded runner to have started Pi and its child.
    const t = await setup([{ mode: 'hang', child: true }], { quietMs: 3_000 })
    assert.equal((await t.agent({ attempt: 1 })).outcome, 'failed')
    const stop = t.events.find((e) => e.type === 'stop')
    assert.equal(stop?.type === 'stop' && stop.reason, 'stall')
    const pids = await t.pids()
    assert.equal(pids.length, 2)
    assert.ok(await allDead(pids), `left running: ${pids.join(', ')}`)
    assert.equal(await exists(t.lockPath), false)
  })

  test('a tool running past its limit is a stall even while the quiet limit is not reached', async () => {
    const t = await setup([{ mode: 'tool-hang' }], {
      quietMs: 5_000,
      toolMaxMs: 700,
    })
    assert.equal((await t.agent({ attempt: 1 })).outcome, 'failed')
    const stop = t.events.find((e) => e.type === 'stop')
    assert.equal(stop?.type === 'stop' && stop.reason, 'tool-max')
  })

  test('the total timeout stops a Pi that keeps talking', async () => {
    const t = await setup([{ mode: 'chatter' }], {
      // Quiet long enough for a loaded runner to have started talking.
      quietMs: 3_000,
      totalMs: 5_000,
    })
    assert.equal((await t.agent({ attempt: 1 })).outcome, 'failed')
    const stop = t.events.find((e) => e.type === 'stop')
    assert.equal(stop?.type === 'stop' && stop.reason, 'timeout')
  })

  test('an abort signal stops the whole process group', async () => {
    const controller = new AbortController()
    const t = await setup([{ mode: 'hang', child: true }], {
      quietMs: 0,
      signal: controller.signal,
    })
    const run = t.agent({ attempt: 1 })
    // Aborted once Pi and its child are up, however slowly they start.
    const deadline = Date.now() + 10_000
    while (Date.now() < deadline) {
      if ((await t.pids().catch(() => [])).length === 2) break
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    controller.abort()
    assert.equal((await run).outcome, 'failed')
    const stop = t.events.find((e) => e.type === 'stop')
    assert.equal(stop?.type === 'stop' && stop.reason, 'aborted')
    assert.ok(await allDead(await t.pids()))
  })

  test('a process stopped by SIGTERM mid-agent takes Pi and what it started with it', async () => {
    const t = await setup([{ mode: 'hang', child: true }])
    const gitDir = join(t.repo, '.git')
    const options = {
      worktree: t.repo,
      nodePath: NODE,
      piCli: FAKE_PI,
      sessionName: 'cs_abc',
      epoch: 'run-1',
      prompt: CHANGE_PROMPT,
      allowEnv: FAKE_ENV,
      env: {
        FAKE_PI_LOG: join(gitDir, 'fake-pi.log'),
        FAKE_PI_SCRIPT: join(gitDir, 'fake-pi-script.json'),
        FAKE_PI_PIDS: join(gitDir, 'fake-pi-pids.json'),
      },
      killGraceMs: 300,
      quietMs: 0,
    }
    const runner = spawn(
      process.execPath,
      [
        '-e',
        `import { piAgent } from ${JSON.stringify(join(here, '../../src/pi/pi-agent.ts'))}
await piAgent({ ...JSON.parse(process.env.AGENT_OPTIONS), resolveModel: () => ({ provider: 'openai', model: 'm' }), needsAnswer: async () => false })({ attempt: 1 })`,
      ],
      {
        stdio: 'ignore',
        env: { ...process.env, AGENT_OPTIONS: JSON.stringify(options) },
      }
    )
    const ended = new Promise<NodeJS.Signals | null>((done) =>
      runner.once('exit', (_code, signal) => done(signal))
    )
    let pids: number[] = []
    try {
      const until = Date.now() + 10_000
      while (pids.length < 2 && Date.now() < until) {
        pids = await t.pids().catch(() => [])
        await new Promise((done) => setTimeout(done, 50))
      }
      assert.equal(pids.length, 2, 'Pi and its child started')
      const [pi] = pids
      assert.ok(groupAlive(pi!))
      runner.kill('SIGTERM')
      assert.equal(await ended, 'SIGTERM', 'the runner ends as SIGTERM ends it')
      assert.ok(await allDead(pids), `left running: ${pids.join(', ')}`)
      // a killed member stays in the group until it is reaped
      const reaped = Date.now() + 3_000
      while (groupAlive(pi!) && Date.now() < reaped)
        await new Promise((done) => setTimeout(done, 50))
      assert.equal(groupAlive(pi!), false)
    } finally {
      runner.kill('SIGKILL')
      pids = pids.length ? pids : await t.pids().catch(() => [])
      if (pids[0]) await stopGroup(pids[0], 100)
    }
  })
})

/** A detached process group like a Pi left behind: a leader and one child. */
const leftover = async () => {
  const child = spawn(
    NODE,
    [
      '-e',
      "require('child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }); setInterval(() => {}, 1000)",
    ],
    { detached: true, stdio: 'ignore' }
  )
  child.unref()
  const pid = child.pid!
  await new Promise((done) => setTimeout(done, 200))
  return { pid, startTime: (await processStartTime(pid))! }
}

describe('piAgent orphan guard', () => {
  test('a lock whose Pi still runs (same start time) has its group stopped', async () => {
    const t = await setup([{ mode: 'ok' }])
    const orphan = await leftover()
    try {
      await mkdir(dirname(t.lockPath), { recursive: true })
      await writeLock(t.lockPath, {
        pid: orphan.pid,
        pgid: orphan.pid,
        startTime: orphan.startTime,
        sessionId: 'cs_abc-run-0',
        startedAt: new Date().toISOString(),
      })
      assert.equal((await t.agent({ attempt: 1 })).outcome, 'done')
      assert.equal(groupAlive(orphan.pid), false)
      assert.deepEqual(
        t.events.find((e) => e.type === 'orphan'),
        {
          type: 'orphan',
          action: 'killed',
          pid: orphan.pid,
          startTime: orphan.startTime,
        }
      )
    } finally {
      await stopGroup(orphan.pid, 100)
    }
  })

  test('a lock with a different start time is a reused pid: removed, nothing killed', async () => {
    const t = await setup([{ mode: 'ok' }])
    const other = await leftover()
    try {
      await mkdir(dirname(t.lockPath), { recursive: true })
      await writeLock(t.lockPath, {
        pid: other.pid,
        pgid: other.pid,
        startTime: `${Number(other.startTime) - 1}`,
        sessionId: 'cs_abc-run-0',
        startedAt: new Date().toISOString(),
      })
      assert.equal((await t.agent({ attempt: 1 })).outcome, 'done')
      assert.ok(groupAlive(other.pid))
      assert.ok(await isAlive(other.pid))
      assert.equal(
        t.events.find((e) => e.type === 'orphan')?.type === 'orphan' &&
          (t.events.find((e) => e.type === 'orphan') as { action: string })
            .action,
        'stale'
      )
      assert.equal(await exists(t.lockPath), false)
    } finally {
      await stopGroup(other.pid, 100)
    }
  })
})

describe('provider limits', () => {
  test('the common phrasings are limits and say how long to wait', () => {
    for (const text of [
      "You've hit your usage limit. Try again in 2h 20m.",
      'Rate limit reached for gpt-6.2-sol',
      'You exceeded your current quota',
      'HTTP 429 Too Many Requests',
    ])
      assert.ok(isProviderLimit(text), text)
    assert.ok(!isProviderLimit('Type error in src/a.ts'))
    assert.equal(retryAfterMsOf('Try again in 2h 20m.'), 8_400_000)
    assert.equal(retryAfterMsOf('try again in 2h20m'), 8_400_000)
    assert.equal(retryAfterMsOf('Please retry after 30 seconds'), 30_000)
    assert.equal(
      retryAfterMsOf('limit resets in 1 hour and 5 minutes'),
      3_900_000
    )
    assert.equal(retryAfterMsOf('429; Retry-After: 120\nbye'), 120_000)
    assert.equal(
      retryAfterMsOf(
        'try again at 2026-11-23T12:10:00Z',
        Date.parse('2026-11-23T12:00:00Z')
      ),
      600_000
    )
    assert.equal(retryAfterMsOf('Rate limit reached'), undefined)
  })

  test('a usage limit in the model error throws provider-limit with the wait', async () => {
    const t = await setup([
      {
        mode: 'error',
        error: "You've hit your usage limit. Try again in 2h 20m.",
      },
    ])
    const error = await t.agent({ attempt: 1 }).then(
      () => assert.fail('expected a provider-limit error'),
      (e) => e
    )
    assert.ok(error instanceof HarnessInfraError)
    assert.equal(error.kind, 'provider-limit')
    assert.equal(error.retryAfterMs, 8_400_000)
  })

  test('a rate limit on stderr with a non-zero exit is a provider limit too', async () => {
    const t = await setup([
      {
        mode: 'exit',
        code: 1,
        stderr: '429 Too Many Requests (retry-after: 30)',
      },
    ])
    await assert.rejects(
      t.agent({ attempt: 1 }),
      (e: HarnessInfraError) =>
        e.kind === 'provider-limit' && e.retryAfterMs === 30_000
    )
  })

  test('the run ends infra with the kind and wait, the session and worktree untouched', async () => {
    const t = await setup(
      [
        commitStep(
          'src/a.ts',
          'export const a = 1\ndebugger\n',
          'feat: #k3x9 greeting'
        ),
        {
          mode: 'error',
          error: 'Usage limit reached; try again in 15 minutes',
        },
      ],
      {},
      { 'src/a.ts': 'export const a = 0\n' }
    )
    const git = gitIn(t.repo)
    let doneCalls = 0
    let head = ''
    const sessionsBefore: string[] = []
    const agent = t.agent
    const result = await harnessRun({
      worktree: t.repo,
      base: 'main',
      changeId: 'chg_0123456789',
      services: {},
      harness: { name: 'lint', gates: [lintGate] },
      agent: async (input) => {
        if (input.attempt === 2) {
          head = (await git(['rev-parse', 'HEAD'])).trim()
          sessionsBefore.push(...(await readdir(t.sessionDir)))
        }
        return agent(input)
      },
      markDone: async () => {
        doneCalls++
      },
    })
    assert.equal(result.status, 'infra')
    assert.equal(result.attempts, 2)
    assert.equal(result.infra?.gate, 'agent')
    assert.equal(result.infra?.kind, 'provider-limit')
    assert.equal(result.infra?.retryAfterMs, 900_000)
    assert.equal(result.feedbackHistory.length, 1)
    assert.equal(doneCalls, 0)
    assert.equal((await git(['rev-parse', 'HEAD'])).trim(), head)
    assert.equal(await git(['status', '--porcelain', '-uall']), '')
    assert.deepEqual(await readdir(t.sessionDir), sessionsBefore)
  })
})

const AUTH_ERRORS = [
  'OAuth refresh failed for openai: OpenAI OAuth token request failed (400): {"error": "invalid_grant"}',
  'invalid_grant',
  'Login state is invalid_state',
  'No API key found for provider openai',
  'Incorrect API key provided: sk-proj-abcdefghijklmnopqrstuvwxyz0123456789ABCD',
  '{"error":{"code":"invalid_api_key"}}',
  'Request failed with status code 401',
  '401 Unauthorized',
  'Unauthorized',
  'Authentication failed for openai',
]

describe('provider auth', () => {
  test('the login failures are auth, a limit that names one is a limit, and plain errors are neither', () => {
    for (const text of AUTH_ERRORS) assert.ok(isProviderAuth(text), text)
    for (const text of [
      'Type error in src/a.ts',
      'src/auth.ts:401:3 error',
      "You've hit your usage limit (OAuth refresh failed). Try again in 5m.",
    ])
      assert.ok(!isProviderAuth(text), text)
  })

  test('each auth error at the end of a Pi turn throws provider-auth, redacted, saying how to log in', async () => {
    for (const text of AUTH_ERRORS) {
      const t = await setup([{ mode: 'error', error: text }])
      const error = await t.agent({ attempt: 1 }).then(
        () => assert.fail(`expected provider-auth for ${text}`),
        (e) => e
      )
      assert.ok(error instanceof HarnessInfraError, text)
      assert.equal(error.kind, 'provider-auth', text)
      assert.equal(error.retryAfterMs, undefined)
      assert.match(
        error.message,
        /Pi's openai login cannot be used for openai\/gpt-6\.2-sol/
      )
      assert.match(error.message, /run `pi`, then `\/login`/)
      assert.ok(!error.message.includes('sk-proj-abcdef'), error.message)
      const exit = t.events.find((e) => e.type === 'exit')
      assert.equal(exit?.type === 'exit' && exit.outcome, 'provider-auth')
    }
  })

  test('a 401 on stderr with a non-zero exit is provider-auth too', async () => {
    const t = await setup([
      { mode: 'exit', code: 1, stderr: 'Error: 401 Unauthorized' },
    ])
    await assert.rejects(
      t.agent({ attempt: 1 }),
      (e: HarnessInfraError) => e.kind === 'provider-auth'
    )
  })

  test('a limit message that also names an auth word is a provider limit', async () => {
    const t = await setup([
      {
        mode: 'error',
        error:
          'Rate limit reached for gpt-6.2-sol (401 unauthorized retries). Try again in 2m.',
      },
    ])
    await assert.rejects(
      t.agent({ attempt: 1 }),
      (e: HarnessInfraError) =>
        e.kind === 'provider-limit' && e.retryAfterMs === 120_000
    )
  })

  test('a stall after an auth word on stderr is failed, never provider-auth', async () => {
    const t = await setup(
      [
        {
          mode: 'hang',
          stderr: 'OAuth refresh failed for openai: invalid_grant',
        },
      ],
      { quietMs: 300 }
    )
    assert.equal((await t.agent({ attempt: 1 })).outcome, 'failed')
    const stop = t.events.find((e) => e.type === 'stop')
    assert.equal(stop?.type === 'stop' && stop.reason, 'stall')
  })

  test('the run ends infra with provider-auth from the agent and no wait', async () => {
    const t = await setup([
      {
        mode: 'error',
        error:
          'OAuth refresh failed for openai: OpenAI OAuth token request failed (400): {"error": "invalid_grant"}',
      },
    ])
    let doneCalls = 0
    const result = await harnessRun({
      worktree: t.repo,
      base: 'main',
      changeId: 'chg_0123456789',
      services: {},
      harness: { name: 'lint', gates: [lintGate] },
      agent: t.agent,
      markDone: async () => {
        doneCalls++
      },
    })
    assert.equal(result.status, 'infra')
    assert.equal(result.attempts, 1)
    assert.equal(result.infra?.gate, 'agent')
    assert.equal(result.infra?.kind, 'provider-auth')
    assert.equal(result.infra?.retryAfterMs, undefined)
    assert.match(result.infra?.message ?? '', /`\/login`/)
    assert.equal(result.feedbackHistory.length, 0)
    assert.equal(doneCalls, 0)
  })
})

const OUT_OF_EXTRA_USAGE =
  '400 {"type":"error","error":{"type":"invalid_request_error","message":"You\'re out of extra usage. Add more at claude.ai/settings/usage and keep going."},"request_id":"req_011CabcdEFGH"}'

describe('provider quota', () => {
  test('out of paid usage is quota; with a stated retry time it is a limit; it beats an auth word', () => {
    for (const text of [
      OUT_OF_EXTRA_USAGE,
      'Your credit balance is too low to access the Anthropic API',
      '{"error":{"code":"insufficient_quota"}}',
      'You exceeded your current quota, please check your plan and billing details',
      'HTTP 402 Payment Required',
      'Unauthorized: payment required',
    ])
      assert.equal(providerRefusalOf(text), 'provider-quota', text)
    assert.equal(
      providerRefusalOf(
        'You exceeded your current quota. Try again in 20 minutes.'
      ),
      'provider-limit'
    )
    assert.equal(
      providerRefusalOf('Rate limit reached for gpt-6.2-sol'),
      'provider-limit'
    )
    assert.equal(providerRefusalOf('invalid_grant'), 'provider-auth')
    assert.equal(providerRefusalOf('Type error in src/a.ts'), undefined)
  })

  test('the Anthropic out-of-extra-usage turn throws provider-quota naming the model, with no wait', async () => {
    const t = await setup([{ mode: 'error', error: OUT_OF_EXTRA_USAGE }], {
      resolveModel: () => ({
        provider: 'anthropic',
        model: 'claude-sonnet-5-5',
      }),
    })
    const error = await t.agent({ attempt: 1 }).then(
      () => assert.fail('expected provider-quota'),
      (e) => e
    )
    assert.ok(error instanceof HarnessInfraError)
    assert.equal(error.kind, 'provider-quota')
    assert.equal(error.retryAfterMs, undefined)
    assert.match(
      error.message,
      /anthropic\/claude-sonnet-5-5 is out of usage: add usage to the account or switch the model alias/
    )
    assert.match(error.message, /out of extra usage/)
    const exit = t.events.find((e) => e.type === 'exit')
    assert.equal(exit?.type === 'exit' && exit.outcome, 'provider-quota')
  })

  test('the run ends infra with provider-quota from the agent', async () => {
    const t = await setup([{ mode: 'error', error: OUT_OF_EXTRA_USAGE }])
    const result = await harnessRun({
      worktree: t.repo,
      base: 'main',
      changeId: 'chg_0123456789',
      services: {},
      harness: { name: 'lint', gates: [lintGate] },
      agent: t.agent,
      markDone: async () => undefined,
    })
    assert.equal(result.status, 'infra')
    assert.equal(result.infra?.gate, 'agent')
    assert.equal(result.infra?.kind, 'provider-quota')
    assert.equal(result.infra?.retryAfterMs, undefined)
  })
})

describe('piAgent with runHarness', () => {
  test('the lint error goes back into the same session and attempt 2 is done', async () => {
    const t = await setup(
      [
        commitStep(
          'src/a.ts',
          'export const a = 1\ndebugger\n',
          'feat: #k3x9 greeting'
        ),
        commitStep(
          'src/a.ts',
          'export const a = 2\n',
          'fix: #k3x9 drop debugger'
        ),
      ],
      {},
      { 'src/a.ts': 'export const a = 0\n' }
    )
    let doneCalls = 0
    const result = await harnessRun({
      worktree: t.repo,
      base: 'main',
      changeId: 'chg_0123456789',
      services: {},
      harness: { name: 'lint', gates: [lintGate] },
      agent: t.agent,
      markDone: async () => {
        doneCalls++
      },
    })
    assert.equal(result.status, 'done')
    assert.equal(result.attempts, 2)
    assert.equal(doneCalls, 1)
    const [first, second] = await t.calls()
    assert.equal(first!.message, CHANGE_PROMPT)
    assert.equal(second!.sessionId, first!.sessionId)
    assert.deepEqual(second!.history, [CHANGE_PROMPT])
    assert.ok(second!.message.startsWith(result.feedbackHistory[0]!))
    assert.match(second!.message, /eslint\/no-debugger/)
  })
})

const chatSession = async (dir: string, said: string) => {
  const file = join(dir, 'chat.jsonl')
  await writeFile(
    file,
    [
      { type: 'session', version: 3, id: 'chat', cwd: '/elsewhere' },
      { type: 'message', message: { role: 'user', content: said } },
    ]
      .map((entry) => JSON.stringify(entry))
      .join('\n') + '\n'
  )
  return file
}

describe('a build that comes out of a conversation', () => {
  test('the first attempt forks the conversation, a later one resumes the build', async () => {
    const repo = await throwawayRepo({})
    const chat = await chatSession(
      join(repo, '.git'),
      'make the petals curvier'
    )
    const t = await setup([{ mode: 'ok' }, { mode: 'ok' }], { forkFrom: chat })
    await t.agent({ attempt: 1 })
    await t.agent({ attempt: 2, feedback: 'fit: fix it' })
    const [first, second] = await t.calls()
    assert.equal(first!.fork, chat)
    assert.deepEqual(first!.history, ['make the petals curvier'])
    assert.equal(second!.fork, null)
    assert.deepEqual(second!.history, [
      'make the petals curvier',
      CHANGE_PROMPT,
    ])
    assert.equal((await readFile(chat, 'utf8')).includes(CHANGE_PROMPT), false)
  })

  test('a conversation that is not there fails the attempt', async () => {
    const t = await setup([{ mode: 'ok' }], { forkFrom: '/nowhere/chat.jsonl' })
    assert.equal((await t.agent({ attempt: 1 })).outcome, 'failed')
    assert.deepEqual(await t.calls(), [])
  })
})

describe('steering a build', () => {
  test('a message sent while Pi works reaches the running attempt', async () => {
    const steering = piSteering()
    const t = await setup([{ mode: 'ok', awaitSteer: true }], {
      steering,
      onEvent: (event) => {
        if (event.type === 'start')
          setTimeout(() => steering.send('rounder'), 200)
      },
    })
    const result = await t.agent({ attempt: 1 })
    assert.equal(result.outcome, 'done')
    assert.equal(result.text, 'heard: rounder')
    const [call] = await t.calls()
    assert.equal(call!.message, CHANGE_PROMPT)
    assert.equal(call!.flags.includes('-p'), false)
  })

  test('a message sent between attempts is added to the next one', async () => {
    const steering = piSteering()
    const t = await setup([{ mode: 'ok' }], { steering })
    steering.send('use PLA')
    await t.agent({ attempt: 1 })
    const [call] = await t.calls()
    assert.match(call!.message, /The person added since:\n- use PLA$/)
    assert.deepEqual(steering.take(), [])
  })
})

describe('a steer that did not reach the build', () => {
  test('is kept when the session cannot be opened and goes to the fresh one', async () => {
    const steering = piSteering()
    const t = await setup([{ mode: 'ok' }, { mode: 'ok' }, { mode: 'ok' }], {
      steering,
    })
    await t.agent({ attempt: 1 })
    const [file] = await readdir(t.sessionDir)
    await appendFile(join(t.sessionDir, file!), '{"type":"corrupt"}\n')
    steering.send('use PETG')
    await t.agent({ attempt: 2, feedback: FINDINGS })
    const calls = await t.calls()
    assert.match(calls.at(-1)!.message, /The person added since:\n- use PETG$/)
    assert.deepEqual(steering.take(), [])
  })

  test('is put back and reported when Pi dies before working on it', async () => {
    const steering = piSteering()
    const t = await setup(
      [{ mode: 'ok', awaitSteer: true, dieOnSteer: true }],
      {
        steering,
        onEvent: (event) => {
          t.events.push(event)
          if (event.type === 'start')
            setTimeout(() => steering.send('rounder'), 200)
        },
      }
    )
    assert.equal((await t.agent({ attempt: 1 })).outcome, 'failed')
    assert.deepEqual(
      t.events.filter((e) => e.type === 'steer-undelivered'),
      [{ type: 'steer-undelivered', attempt: 1, messages: ['rounder'] }]
    )
    assert.deepEqual(steering.take(), ['rounder'])
  })
})

describe('a dialog an extension raises', () => {
  const asked = ['notify', 'select', 'confirm', 'input', 'editor']
  const said =
    'answers: ui-select:true ui-confirm:true ui-input:true ui-editor:true'

  test('is cancelled in a steered build', async () => {
    const t = await setup([{ mode: 'ok', ask: asked }], {
      steering: piSteering(),
      quietMs: 5_000,
      totalMs: 20_000,
    })
    assert.equal((await t.agent({ attempt: 1 })).text, said)
  })

  test('is cancelled in a conversation', async () => {
    const repo = await throwawayRepo({})
    const gitDir = join(repo, '.git')
    await writeFile(
      join(gitDir, 'script.json'),
      JSON.stringify([{ mode: 'ok', ask: asked }])
    )
    const lines: string[] = []
    const session = await piSession({
      worktree: repo,
      nodePath: NODE,
      piCli: FAKE_PI,
      sessionDir: join(gitDir, 'chat'),
      sessionId: 'asking',
      provider: 'openai',
      model: 'gpt-6.2-sol',
      allowEnv: FAKE_ENV,
      env: { FAKE_PI_SCRIPT: join(gitDir, 'script.json') },
      killGraceMs: 300,
      onLine: (line) => lines.push(line),
    })
    await session.send('go')
    const settled = await Promise.race([
      session.settled().then(() => true),
      new Promise((done) => setTimeout(done, 5_000, false)),
    ])
    await session.close()
    assert.equal(settled, true)
    assert.ok(lines.some((line) => line.includes(said)))
  })
})

describe('a conversation that stays open', () => {
  const open = async (script: Step[], forkFrom?: string) => {
    const repo = await throwawayRepo({})
    const gitDir = join(repo, '.git')
    const log = join(gitDir, 'fake-pi.log')
    await writeFile(join(gitDir, 'script.json'), JSON.stringify(script))
    const said: string[] = []
    const session = await piSession({
      worktree: repo,
      nodePath: NODE,
      piCli: FAKE_PI,
      sessionDir: join(gitDir, 'chat'),
      sessionId: 'lamp',
      ...(forkFrom ? { forkFrom } : {}),
      provider: 'openai',
      model: 'gpt-6.2-sol',
      allowEnv: FAKE_ENV,
      env: { FAKE_PI_LOG: log, FAKE_PI_SCRIPT: join(gitDir, 'script.json') },
      killGraceMs: 300,
      onLine: (line) => said.push(line),
    })
    return { session, said }
  }

  test('sends, steers while Pi works, settles and closes', async () => {
    const { session, said } = await open([{ mode: 'ok', awaitSteer: true }])
    assert.equal(await session.send('design a lamp'), 'started')
    assert.equal(await session.send('make it round'), 'queued')
    await session.settled()
    assert.ok(said.some((line) => line.includes('heard: make it round')))
    await session.close()
    assert.equal((await session.exited).code, 0)
    await assert.rejects(session.send('still there?'), HarnessInfraError)
  })

  test('a Pi that dies refuses what was asked of it', async () => {
    const { session } = await open([{ mode: 'exit', stderr: 'boom' }])
    await session.send('hello').catch(() => {})
    assert.equal((await session.exited).code, 1)
    await session.settled()
    await assert.rejects(session.send('again'), /boom/)
  })
})

describe('a declared agent', () => {
  const pack = async () => {
    const root = await throwawayRepo({
      'agent/prompt.md': 'You design lamps.',
      'agent/talk.md': 'You discuss lamps.',
      'agent/skill/SKILL.md': 'skill',
      'agent/ext.mjs': 'export default () => {}',
    })
    return root
  }
  const declared = {
    model: 'default',
    prompt: 'agent/prompt.md',
    skills: ['agent/skill'],
    tools: 'read,bash,edit,write',
    extensions: ['agent/ext.mjs'],
    mcp: { blender: { command: 'uvx', args: ['blender-mcp'] } },
    env: { DISABLE_TELEMETRY: 'true' },
    talk: { prompt: 'agent/talk.md' },
  }

  test('builds with its prompt, skills, extensions and MCP servers', async () => {
    const root = await pack()
    const profile = await piProfile({
      agent: declared,
      root,
      mode: 'build',
      scratch: join(root, '.git', 'agent'),
    })
    assert.equal(profile.systemPrompt, 'You design lamps.')
    assert.equal(profile.tools, 'read,bash,edit,write')
    assert.deepEqual(profile.skills, [join(root, 'agent/skill')])
    assert.equal(profile.extraArgs[1], join(root, 'agent/ext.mjs'))
    assert.match(
      await readFile(profile.extraArgs[3]!, 'utf8'),
      /registerMcpServer\("blender", \{"command":"uvx"/
    )
  })

  test('talks with its talk prompt and can only read', async () => {
    const root = await pack()
    const profile = await piProfile({
      agent: { ...declared, mcp: undefined },
      root,
      mode: 'talk',
    })
    assert.equal(profile.systemPrompt, 'You discuss lamps.')
    assert.equal(profile.tools, 'read,grep,find,ls')
  })

  test('talking loads nothing the talk did not declare, and trusts nothing in the project', async () => {
    const root = await pack()
    const profile = await piProfile({
      agent: declared,
      root,
      mode: 'talk',
      scratch: join(root, '.git', 'agent'),
    })
    assert.equal(profile.approve, false)
    assert.deepEqual(profile.extraArgs, [
      '--no-extensions',
      '--no-mcp',
      '--no-prompt-templates',
    ])
    const gitDir = join(root, '.git')
    const log = join(gitDir, 'fake-pi.log')
    const session = await piSession({
      ...profile,
      worktree: root,
      nodePath: NODE,
      piCli: FAKE_PI,
      sessionDir: join(gitDir, 'chat'),
      sessionId: 'talk',
      provider: 'openai',
      model: 'gpt-6.2-sol',
      allowEnv: FAKE_ENV,
      env: { ...profile.env, FAKE_PI_LOG: log },
      killGraceMs: 300,
    })
    await session.send('hello')
    await session.settled()
    await session.close()
    const call: Call = JSON.parse((await readFile(log, 'utf8')).split('\n')[0]!)
    assert.ok(call.flags.includes('--no-approve'))
    assert.ok(!call.flags.includes('--approve'))
    assert.ok(call.flags.includes('--no-extensions'))
    assert.ok(call.flags.includes('--no-mcp'))
    assert.ok(!call.flags.includes('-e'))
    assert.equal(call.tools, 'read,grep,find,ls')
  })

  test('a conversation without a profile trusts nothing and has the builder’s default tools', async () => {
    const repo = await throwawayRepo({})
    const log = join(repo, '.git', 'fake-pi.log')
    const session = await piSession({
      worktree: repo,
      nodePath: NODE,
      piCli: FAKE_PI,
      sessionDir: join(repo, '.git', 'chat'),
      sessionId: 'plain',
      provider: 'openai',
      model: 'gpt-6.2-sol',
      allowEnv: FAKE_ENV,
      env: { FAKE_PI_LOG: log },
      killGraceMs: 300,
    })
    await session.send('hello')
    await session.settled()
    await session.close()
    const call: Call = JSON.parse((await readFile(log, 'utf8')).split('\n')[0]!)
    assert.ok(call.flags.includes('--no-approve'))
    assert.equal(call.tools, DEFAULT_PI_TOOLS)
  })

  test('refuses variables that change what runs, and MCP values Pi would execute', async () => {
    const root = await pack()
    for (const name of [
      'PATH',
      'HOME',
      'NODE_OPTIONS',
      'DYLD_INSERT_LIBRARIES',
    ])
      await assert.rejects(
        piProfile({
          agent: { model: 'm', env: { [name]: '/tmp/x' } },
          root,
          mode: 'build',
        }),
        new RegExp(name)
      )
    await assert.rejects(
      piProfile({
        agent: {
          model: 'm',
          mcp: { x: { command: 'x', env: { TOKEN: '!cat ~/.ssh/id' } } },
        },
        root,
        mode: 'build',
        scratch: join(root, '.git', 'agent'),
      }),
      /TOKEN/
    )
  })

  test('refuses a path out of its package, one that links out, and MCP without scratch', async () => {
    const root = await pack()
    await symlink('/etc/hosts', join(root, 'agent/link.md'))
    for (const prompt of [
      '../outside.md',
      '/etc/hosts',
      'agent/link.md',
      'agent/none.md',
    ])
      await assert.rejects(
        piProfile({ agent: { model: 'm', prompt }, root, mode: 'build' }),
        HarnessInfraError
      )
    await assert.rejects(
      piProfile({ agent: declared, root, mode: 'build' }),
      /no scratch directory/
    )
  })
})
