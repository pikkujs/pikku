import { defineHTTPRoutes } from '#pikku/addon/http/pikku-http-types.gen.js'
import { defineChannelRoutes } from '@pikku/core/channel'
import { defineCLICommands } from '@pikku/core/cli'
import { hello, helloEvents } from './hello.functions.js'

export const helloRoutes = defineHTTPRoutes({
  basePath: '/ext',
  tags: ['greetings'],
  routes: {
    hello: { method: 'get', route: '/hello', func: hello },
    events: {
      method: 'get',
      route: '/hello/events',
      func: helloEvents,
      sse: true,
    },
  },
})

export const helloChannel = defineChannelRoutes({
  hello: { func: hello },
  follow: { func: helloEvents },
})

export const helloCommands = defineCLICommands({
  hello: { func: hello, options: {} },
})
