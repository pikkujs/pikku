import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  existsSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  assertPortFree,
  createReadyBarrier,
  pickSpawnPort,
  spawnDevServer,
} from '../../src/server/spawn-dev-server.js'
import {
  SERVER_READY_MARKER,
  serverReadyLine,
} from '../../src/server/server-ready.js'

const listenOnFreePort = (): Promise<{
  port: number
  close: () => Promise<void>
}> =>
  new Promise((resolve) => {
    const server = createServer()
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number }
      resolve({
        port,
        close: () => new Promise<void>((done) => server.close(() => done())),
      })
    })
  })

test('a free port is accepted', async () => {
  const { port, close } = await listenOnFreePort()
  await close()
  await assertPortFree(port)
})

test('an occupied port is rejected by name', async () => {
  const { port, close } = await listenOnFreePort()
  try {
    await assert.rejects(
      () => assertPortFree(port),
      (error: Error) => error.message.includes(`Port ${port} is already in use`)
    )
  } finally {
    await close()
  }
})

test('a configured port that is free is the one a spawned server takes', async () => {
  const { port, close } = await listenOnFreePort()
  await close()
  assert.equal(await pickSpawnPort({ port }), port)
})

test('a configured port that is taken moves the spawned server to a free one', async () => {
  const { port, close } = await listenOnFreePort()
  try {
    const picked = await pickSpawnPort({ port })
    assert.notEqual(picked, port)
    await assertPortFree(picked)
  } finally {
    await close()
  }
})

test('a port asked for explicitly is kept, and a taken one still fails by name', async () => {
  const { port, close } = await listenOnFreePort()
  try {
    await assert.rejects(
      () => pickSpawnPort({ port, fixed: true }),
      (error: Error) => error.message.includes(`Port ${port} is already in use`)
    )
  } finally {
    await close()
  }
})

test('the barrier resolves on the line the server actually prints', async () => {
  const barrier = createReadyBarrier('Server')
  barrier.observe(
    'pikku-node-http-server: listening on http://127.0.0.1:4077\n'
  )
  barrier.observe(`${serverReadyLine('localhost', 4077)}\n`)
  await barrier.wait({ timeoutMs: 200, pollMs: 1 })
})

test('the listening line alone is not readiness', async () => {
  const barrier = createReadyBarrier('Server')
  // `listening on …` is logged inside server.start(), BEFORE afterStart runs —
  // treating it as ready races whatever the project seeds there.
  barrier.observe(
    'pikku-node-http-server: listening on http://127.0.0.1:4077\n'
  )
  await assert.rejects(
    () => barrier.wait({ timeoutMs: 20, pollMs: 1 }),
    (error: Error) => error.message.includes('did not report ready')
  )
})

test('the marker is found even when it lands split across two chunks', async () => {
  const barrier = createReadyBarrier('Server')
  const line = serverReadyLine('localhost', 4077)
  const cut = line.indexOf(SERVER_READY_MARKER) + 5
  barrier.observe(line.slice(0, cut))
  await assert.rejects(() => barrier.wait({ timeoutMs: 20, pollMs: 1 }))
  barrier.observe(line.slice(cut))
  await barrier.wait({ timeoutMs: 200, pollMs: 1 })
})

test('it fails fast when the server dies, naming the exit code', async () => {
  const barrier = createReadyBarrier('Server')
  barrier.markExited(1)
  await assert.rejects(
    () => barrier.wait({ timeoutMs: 60_000, pollMs: 1 }),
    (error: Error) => error.message.includes('Server exited with code 1')
  )
})

test('a server that goes quiet times out rather than hanging', async () => {
  const barrier = createReadyBarrier('Server')
  await assert.rejects(
    () => barrier.wait({ timeoutMs: 20, pollMs: 1 }),
    (error: Error) => error.message.includes('did not report ready within')
  )
})

/** Spawns a stand-in for the CLI, so this needs no built app. */
const withSpawnedServer = async (
  run: (
    server: Awaited<ReturnType<typeof spawnDevServer>>,
    isAlive: () => boolean,
    currentAlive: () => boolean
  ) => Promise<void>,
  {
    frontends,
    platformServices,
  }: { frontends?: boolean; platformServices?: string[] } = {}
) => {
  const dir = mkdtempSync(join(tmpdir(), 'spawn-dev-server-'))
  const pidFile = join(dir, 'pid')
  const pikku = join(dir, 'pikku')
  const argsFile = join(dir, 'args')
  writeFileSync(
    pikku,
    `#!/bin/sh\necho "$@" > "${argsFile}"\necho $$ > "${pidFile}"\necho "${SERVER_READY_MARKER}"\nexec sleep 30\n`
  )
  chmodSync(pikku, 0o755)
  const { port, close } = await listenOnFreePort()
  await close()

  const server = await spawnDevServer({
    cwd: dir,
    port,
    cli: { command: pikku, args: ['--self'] },
    onOutput: () => {},
    ...(frontends === undefined ? {} : { frontends }),
    ...(platformServices === undefined ? {} : { platformServices }),
  })
  let pid = 0
  try {
    await waitFor(() => {
      pid = Number(readFileSync(pidFile, 'utf8').trim())
      return pid > 0
    })
    const args = readFileSync(argsFile, 'utf8').trim()
    assert.equal(
      args,
      `--self dev --port ${port}${frontends === false ? ' --no-frontends' : ''}${(platformServices ?? []).map((m) => ` --platform-services ${m}`).join('')} --test`
    )
    const alive = (id: number) => {
      try {
        process.kill(id, 0)
        return true
      } catch {
        return false
      }
    }
    await run(
      server,
      () => alive(pid),
      () => alive(Number(readFileSync(pidFile, 'utf8')))
    )
  } finally {
    server.kill('SIGKILL')
    rmSync(dir, { recursive: true, force: true })
  }
}

const waitFor = async (condition: () => boolean, timeoutMs = 5_000) => {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      if (condition()) return true
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  return false
}

// `process.once('exit', server.stop)` calls it with the exit code. Read as a
// signal, a clean exit's 0 only asks whether the group is alive, so the server
// outlived every passing run and held its port against the next.
test('a server spawned without frontends is told so', async () => {
  await withSpawnedServer(async () => {}, { frontends: false })
})

test('platform services modules reach dev as repeated flags, in order', async () => {
  await withSpawnedServer(async () => {}, {
    platformServices: ['./src/platform.ts', '@acme/platform-services'],
  })
})

test('stop used as an exit listener still stops the server', async () => {
  await withSpawnedServer(async (server, isAlive) => {
    const exitListener: (code: number) => void = server.stop

    exitListener(0)

    assert.ok(await waitFor(() => !isAlive()), 'the server survived stop')
  })
})

test('kill sends the signal it is given', async () => {
  await withSpawnedServer(async (server, isAlive) => {
    server.kill('SIGKILL')

    assert.ok(await waitFor(() => !isAlive()), 'the server survived kill')
  })
})

test('restart replaces the owned process and keeps the original stop handle', async () => {
  await withSpawnedServer(async (server, originalAlive, currentAlive) => {
    const stop = server.stop
    await server.restart()
    assert.equal(originalAlive(), false)
    await server.waitUntilReady({ timeoutMs: 2000 })
    assert.equal(currentAlive(), true)
    stop()
    assert.ok(await waitFor(() => !currentAlive()))
  })
})

test('a server whose pid cannot be recorded is not left running', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'spawn-dev-server-'))
  const pidFile = join(dir, 'pid')
  const pikku = join(dir, 'pikku')
  writeFileSync(pikku, `#!/bin/sh\necho $$ > "${pidFile}"\nexec sleep 30\n`)
  chmodSync(pikku, 0o755)
  const { port, close } = await listenOnFreePort()
  await close()
  try {
    await assert.rejects(
      spawnDevServer({
        cwd: dir,
        port,
        cli: { command: pikku, args: [] },
        env: { PIKKU_SERVER_PID_FILE: join(dir, 'missing', 'servers') },
        onOutput: () => {},
      }),
      /ENOENT/
    )
    // A server that was ended before it wrote anything is ended too.
    await new Promise((resolve) => setTimeout(resolve, 1000))
    // Killed between creating the file and writing to it, it leaves an empty one,
    // and pid 0 would ask after this process's own group.
    const pid = existsSync(pidFile) && Number(readFileSync(pidFile, 'utf8'))
    if (!pid) return
    const alive = () => {
      try {
        process.kill(pid, 0)
        return true
      } catch {
        return false
      }
    }
    assert.ok(await waitFor(() => !alive()), 'the server survived')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a server that cannot start fails the wait and says why', async () => {
  const { port, close } = await listenOnFreePort()
  await close()
  let output = ''
  const server = await spawnDevServer({
    cwd: tmpdir(),
    port,
    cli: { command: join(tmpdir(), 'no-such-pikku'), args: [] },
    onOutput: (text) => (output += text),
  })
  await assert.rejects(
    server.waitUntilReady({ timeoutMs: 5000 }),
    /before it was ready/
  )
  assert.match(output, /failed to start: .*ENOENT/)
})
