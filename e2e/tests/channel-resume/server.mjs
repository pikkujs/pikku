import { CamelCasePlugin } from 'kysely'
import { createServer } from 'node:http'
import DatabaseSync from 'better-sqlite3'
import { WebSocketServer } from 'ws'
import { pikkuWebsocketHandler } from '@pikku/ws'
import { wireChannel } from '@pikku/core/channel'
import { addHTTPMiddleware, httpRouter } from '@pikku/core/http'
import { installEventHubDistributor } from '@pikku/core/internal/event-hub'
import { pikkuState } from '@pikku/core/state'
import {
  createSQLiteKysely,
  SQLiteKyselyChannelStore,
} from '@pikku/kysely-sqlite'
import {
  applyPikkuSchemas,
  channelSchema,
  channelResumeSchema,
} from '@pikku/kysely'

let channelStore
if (process.argv[4] !== 'bun') {
  const db = createSQLiteKysely(new DatabaseSync(process.argv[2]), {
    plugins: [new CamelCasePlugin()],
  })
  if (process.argv[3] === '0')
    await applyPikkuSchemas(db, [channelSchema, channelResumeSchema])
  channelStore = new SQLiteKyselyChannelStore(db)
  await channelStore.init()
}
const { services } = installEventHubDistributor({ subscriptionRecheckMs: 0 })
const logger = {
  info() {},
  debug() {},
  error: console.error,
  warn: console.warn,
}
pikkuState(null, 'package', 'singletonServices', {
  channelStore,
  logger,
  ...services,
})
pikkuState(null, 'package', 'factories', {})
addHTTPMiddleware(
  '*',
  [
    async (_, { http, setSession }, next) => {
      if (
        http.request.header('authorization') ===
        // oxlint-disable-next-line node/no-process-env -- per-test credential shared with the parent process
        'Bearer ' + process.env.TEST_KEY
      ) {
        await setSession({
          userId: http.request.header('x-test-user') ?? 'alice',
        })
      }
      await next()
    },
  ],
  null
)
let allowWatch = true
process.on('message', (message) => {
  if (message === 'revoke') {
    allowWatch = false
    process.send('revoked')
  }
})
const actions = {
  remember: async (_, { value }, { channel }) => {
    await channel.setState(value)
    return { channelId: channel.channelId, value }
  },
  read: async (_, __, { channel }) => ({
    channelId: channel.channelId,
    value: await channel.getState(),
  }),
  watch: async () => {
    if (!allowWatch) throw new Error('Subscription revoked')
    return 'resume:updates'
  },
  publish: async ({ eventHub }) => {
    await eventHub.publish('resume:updates', { observed: true })
    return { published: true }
  },
}
const meta = {}
const wiring = {}
for (const [name, func] of Object.entries(actions)) {
  meta[name] = { pikkuFuncId: name }
  wiring[name] = { func }
  pikkuState(null, 'function', 'meta')[name] = {
    pikkuFuncId: name,
    inputSchemaName: null,
    outputSchemaName: null,
    ...(name === 'watch'
      ? { subscribe: { topicPattern: 'resume:updates' } }
      : {}),
  }
}
pikkuState(null, 'channel', 'meta', {
  test: {
    name: 'test',
    route: '/test',
    messageWirings: { action: meta },
  },
})
wireChannel({
  name: 'test',
  route: '/test',
  resume: { heartbeat: '200ms', timeout: '5s' },
  onMessageWiring: { action: wiring },
})
httpRouter.initialize()
if (process.argv[4] === 'bun') {
  const { PikkuBunServer } =
    await import('../../../packages/runtimes/bun-server/dist/index.js')
  const server = new PikkuBunServer({ port: 0, hostname: '127.0.0.1' }, logger)
  await server.start()
  process.send(server.port)
} else if (process.argv[4] === 'uws') {
  const { default: uWS } = await import('uWebSockets.js')
  const { pikkuWebsocketHandler: handler } =
    await import('../../../packages/runtimes/uws-handler/dist/index.js')
  const app = uWS.App()
  app.ws('/*', handler({ logger }))
  app.listen('127.0.0.1', 0, (token) =>
    process.send(uWS.us_socket_local_port(token))
  )
} else {
  const server = createServer()
  const wss = new WebSocketServer({ noServer: true })
  pikkuWebsocketHandler({ server, wss, logger })
  server.listen(Number(process.argv[3]), '127.0.0.1', () =>
    process.send(server.address().port)
  )
}
