import { pikkuFunc } from './core.js'

export const direct = pikkuFunc<void, void>({
  func: async ({ graph: { infrastructure: infra }, messaging: channels }) => {
    infra.scope('project')
    const { slack } = channels
    slack.send('hello')
    channels['sms'].send('hello')
    const shadow = (channels: any, id: string) => channels[id]
  },
})

export const whole = pikkuFunc<void, void>({
  func: async (services) => {
    const { graph: g } = services
    g.social.scope('team')
    services.messaging?.email.send('hello')
  },
})

export const dynamic = pikkuFunc<string, void>({
  dynamicServices: ['messaging'],
  func: async ({ messaging, graph }, channel) => {
    messaging[channel].send('hello')
    graph.infrastructure.scope('project')
  },
})

export const computed = pikkuFunc<string, void>({
  dynamicServices: ['graph'],
  func: async ({ messaging }, channel) => messaging[channel].send('hello'),
})

export const escaped = pikkuFunc<void, void>({
  func: async ({ graph }) => passToHelper(graph),
})

export const rest = pikkuFunc<void, void>({
  func: async ({ messaging: { ...providers } }) => passToHelper(providers),
})
